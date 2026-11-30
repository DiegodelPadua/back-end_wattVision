// ==========================================
// SUBSCRIBER DE MEDIÇÕES - WATT VISION
// ==========================================

// Service responsável pelas regras de negócio
// e gravação das medições no banco de dados.
import medicaoService from "../services/medicaoService.js";


// Utiliza a conexão MQTT já criada no mqttClient.js.
import mqttClient from "./mqttClient.js";

// Importa as configurações MQTT.
import mqttConfig from "../config/mqttConfig.js";

// Repository responsável pelos dispositivos IoT.
import dispositivoIotRepository from "../database/monitoramento/dispositivoIotRepository.js";


// ==========================================
// DISPOSITIVOS DETECTADOS VIA MQTT
// ==========================================

// Armazena temporariamente os dispositivos
// identificados pelas mensagens MQTT.
const dispositivosDetectados = new Map();

// Retorna os dispositivos que enviaram
// informações nos últimos 90 segundos.
export function listarDispositivosDetectados() {

    const agora = Date.now();

    for (const [chave, dispositivo] of dispositivosDetectados) {

        if (agora - dispositivo.ultimoContato > 90000) {
            dispositivosDetectados.delete(chave);
        }
    }

    return Array.from(dispositivosDetectados.values());
}


// ==========================================
// ASSINATURA DO TÓPICO
// ==========================================

// Quando o Backend estiver conectado ao broker,
// realiza a assinatura do tópico de medições.
mqttClient.on("connect", () => {

    console.log(
        `[MQTT] Inscrevendo no tópico: ${mqttConfig.topicoMedicoes}`
    );

    mqttClient.subscribe(
        mqttConfig.topicoMedicoes,
        { qos: 0 },
        (erro) => {

            if (erro) {
                console.error(
                    "[MQTT] Erro ao assinar tópico:",
                    erro.message
                );

                return;
            }

            console.log(
                `[MQTT] Inscrito com sucesso em: ${mqttConfig.topicoMedicoes}`
            );
        }
    );
});


// ==========================================
// RECEBIMENTO DAS MENSAGENS
// ==========================================

mqttClient.on("message", async (topico, mensagem) => {

    // Ignora mensagens de outros tópicos.
    if (topico !== mqttConfig.topicoMedicoes) {
        return;
    }

    console.log("");
    console.log("========================================");
    console.log("       NOVA MEDIÇÃO RECEBIDA");
    console.log("========================================");

    console.log(`[MQTT] Tópico: ${topico}`);

    try {

        // Converte o Buffer recebido pelo MQTT para texto.
        const texto = mensagem.toString();

        // Converte o JSON recebido para objeto JavaScript.
        const medicao = JSON.parse(texto);

        // ==========================================
        // IDENTIFICAÇÃO DO DISPOSITIVO RECEBIDO
        // ==========================================

        // Disponibiliza os dados técnicos antes de
        // tentar gravar a medição no banco de dados.
        if (
            typeof medicao?.mac_address === "string" &&
            /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/i.test(medicao.mac_address) &&
            typeof medicao.numero_serie === "string" &&
            Number.isSafeInteger(medicao.id_pzem) &&
            medicao.id_pzem > 0
        ) {

            const mac = medicao.mac_address.toUpperCase();

            // Verifica se o dispositivo já está cadastrado
            // e atualiza sua comunicação no banco.
            const dispositivoCadastrado =
                await dispositivoIotRepository.registrarComunicacao(mac);

            if (dispositivoCadastrado > 0) {

                // Remove o dispositivo da lista de descoberta.
                dispositivosDetectados.delete(mac);

                console.log(
                    `[CONECTIVIDADE] Dispositivo ONLINE: ${mac}`
                );

            } else {

                dispositivosDetectados.set(mac, {

                    // Identificação do dispositivo.
                    identificador: medicao.numero_serie,
                    numero_serie: medicao.numero_serie,
                    mac_address: mac,
                    modelo: "ESP32-DevKitC",
                    versao_firmware: medicao.versao_firmware,

                    // Identificação informada pelo firmware.
                    id_pzem: medicao.id_pzem,

                    // Configurações de rede e MQTT.
                    ssid: medicao.ssid,
                    ip: medicao.ip,
                    broker: medicao.broker,
                    porta: medicao.porta,
                    topico: medicao.topico,
                    client_id: medicao.client_id,

                    // Horário de recebimento pelo backend.
                    ultimoContato: Date.now()
                });

                console.log(
                    `[DESCOBERTA] Dispositivo detectado: ${mac}`
                );

            } // Fecha o else da descoberta.

        } // Fecha o if de validação do dispositivo.

        console.log("[MQTT] Dados recebidos:");
        console.log(medicao);

        // ==========================================
        // VALIDAR ORIGEM DA MEDIÇÃO
        // ==========================================

        // Normaliza o MAC recebido.
        const macRecebido = String(
            medicao?.mac_address || ""
        ).trim().toUpperCase();

        // Verifica se o dispositivo está cadastrado.
        const dispositivoRegistrado =
            await dispositivoIotRepository.buscarPorMac(macRecebido);

        // Impede a gravação de medições de dispositivos
        // desconhecidos ou mensagens sem identificação.
        if (!dispositivoRegistrado) {

            console.warn(
                "[MQTT] Medição ignorada: dispositivo não cadastrado."
            );

            return;
        }


        // ==========================================
        // GRAVAÇÃO DA MEDIÇÃO NO BANCO
        // ==========================================

        try {

            // Envia a medição para a camada de Service.
            // O Service fará as validações e utilizará
            // o Repository para gravar no MySQL.
            const idMedicao = await medicaoService.criar(medicao);

            console.log("");
            console.log(
                `[BANCO] Medição salva com sucesso! ID: ${idMedicao}`
            );

        } catch (erro) {

            console.error("");
            console.error(
                "[BANCO] Erro ao salvar medição:",
                erro.message
            );
        }

    } catch (erro) {

        console.error(
            "[MQTT] Mensagem recebida não contém um JSON válido:",
            erro.message
        );
    }

    console.log("========================================");
    console.log("");
});
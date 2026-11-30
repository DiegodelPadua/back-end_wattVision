
import mqttClient from "./mqttClient.js";
import pool from "../config/database.js";
import comandoRepository from "../database/monitoramento/comandoEquipamentoRepository.js";

// Tópico de confirmação de todos os dispositivos Watt Vision.
const TOPICO_CONFIRMACOES =
    "wattvision/dispositivos/+/confirmacoes";

// Realiza a inscrição no tópico MQTT.
function inscreverConfirmacoes() {

    mqttClient.subscribe(
        TOPICO_CONFIRMACOES,
        { qos: 1 },
        (erro) => {

            if (erro) {
                console.error(
                    "[COMANDO] Erro na inscrição:",
                    erro.message
                );
                return;
            }

            console.log(
                "[COMANDO] Inscrito no tópico de confirmações."
            );
        }
    );
}

// Realiza a inscrição após conexão ou reconexão.
mqttClient.on("connect", inscreverConfirmacoes);

// Também contempla uma conexão já estabelecida.
if (mqttClient.connected) {
    inscreverConfirmacoes();
}

// Recebe as confirmações enviadas pelos dispositivos.
mqttClient.on("message", async (topico, mensagem, pacote) => {

    // Identifica somente os tópicos de confirmação.
    const correspondencia = topico.match(
        /^wattvision\/dispositivos\/ESP32-([0-9A-F]{12})\/confirmacoes$/i
    );

    // Ignora medições e mensagens retidas.
    if (!correspondencia || pacote?.retain) {
        return;
    }

    try {

        // Converte a mensagem MQTT em objeto.
        const dados = JSON.parse(mensagem.toString());

        // Valida o formato da confirmação do firmware.
        if (
            !dados ||
            !Number.isSafeInteger(dados.id_comando) ||
            dados.id_comando <= 0 ||
            dados.acao !== "DESLIGAR" ||
            dados.status !== "EXECUTADO" ||
            dados.gpio !== 5 ||
            dados.nivel !== 0
        ) {
            console.warn("[COMANDO] Confirmação inválida.");
            return;
        }

        // Reconstrói o endereço MAC a partir do tópico.
        const mac = correspondencia[1]
            .match(/.{2}/g)
            .join(":")
            .toUpperCase();

        // Identifica o dispositivo cadastrado no banco.
        const [dispositivos] = await pool.execute(
            `SELECT id
             FROM tbl_dispositivo_iot
             WHERE mac_address = ?`,
            [mac]
        );

        // Ignora dispositivos não identificados.
        if (dispositivos.length !== 1) {
            return;
        }

        // Atualiza somente comandos pendentes
        // vinculados ao dispositivo correspondente.
        const atualizado = await comandoRepository.confirmar(
            dados.id_comando,
            dispositivos[0].id
        );

        // Registra a confirmação no terminal.
        if (atualizado > 0) {

            console.log(
                `[COMANDO] Comando ${dados.id_comando} confirmado.`
            );

            console.log(
                `[COMANDO] ESP32: ${mac} | GPIO 5: LOW`
            );
        }

    } catch (erro) {

        console.error(
            "[COMANDO] Erro ao processar confirmação:",
            erro.message
        );
    }
});

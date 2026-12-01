import mqttClient from "./mqttClient.js";
import pool from "../config/database.js";
import comandoRepository from "../database/monitoramento/comandoEquipamentoRepository.js";

// Tópico de confirmação dos dispositivos Watt Vision.
const TOPICO_CONFIRMACOES =
    "wattvision/dispositivos/+/confirmacoes";

// Inscreve o backend no tópico de confirmações.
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

// Inscrição após conexão ou reconexão.
mqttClient.on("connect", inscreverConfirmacoes);

if (mqttClient.connected) {
    inscreverConfirmacoes();
}

// Processa as confirmações recebidas.
mqttClient.on("message", async (topico, mensagem, pacote) => {

    const correspondencia = topico.match(
        /^wattvision\/dispositivos\/ESP32-([0-9A-F]{12})\/confirmacoes$/i
    );

    // Ignora outros tópicos e mensagens retidas.
    if (!correspondencia || pacote?.retain) {
        return;
    }

    try {

        const dados = JSON.parse(mensagem.toString());

        // Valida o identificador e o formato da confirmação.
        if (
            !dados ||
            !Number.isSafeInteger(dados.id_comando) ||
            dados.id_comando <= 0 ||
            !["DESLIGAR", "LIGAR"].includes(dados.acao) ||
            dados.status !== "EXECUTADO" ||
            dados.gpio !== 5
        ) {
            console.warn("[COMANDO] Confirmação inválida.");
            return;
        }

        // Verifica se o nível lógico corresponde à ação.
        const nivelEsperado =
            dados.acao === "DESLIGAR" ? 0 : 1;

        if (dados.nivel !== nivelEsperado) {
            console.warn("[COMANDO] Nível lógico inválido.");
            return;
        }

        // Reconstrói o endereço MAC.
        const mac = correspondencia[1]
            .match(/.{2}/g)
            .join(":")
            .toUpperCase();

        // Identifica o dispositivo cadastrado.
        const [dispositivos] = await pool.execute(
            `SELECT id
             FROM tbl_dispositivo_iot
             WHERE mac_address = ?`,
            [mac]
        );

        if (dispositivos.length !== 1) {
            return;
        }

        // Confirma somente comandos pendentes,
        // associados ao dispositivo e à ação correta.
        const [resultado] = await pool.execute(`
            UPDATE tbl_comando_equipamento
            SET status = 'Confirmado',
                data_confirmacao = NOW()
            WHERE id = ?
              AND id_dispositivo_iot = ?
              AND acao = ?
              AND status = 'Pendente'
        `, [
            dados.id_comando,
            dispositivos[0].id,
            dados.acao
        ]);

        // Exibe a confirmação lógica no terminal.
        if (resultado.affectedRows > 0) {

            console.log(
                `[COMANDO] ${dados.acao}:${dados.id_comando} confirmado.`
            );

            console.log(
                `[COMANDO] ESP32: ${mac} | GPIO 5: ${
                    dados.nivel === 1 ? "HIGH" : "LOW"
                }`
            );
        }

    } catch (erro) {

        console.error(
            "[COMANDO] Erro ao processar confirmação:",
            erro.message
        );
    }
});
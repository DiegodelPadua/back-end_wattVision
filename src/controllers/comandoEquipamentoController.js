import comandoEquipamentoService from "../services/comandoEquipamentoService.js";

class ComandoEquipamentoController {

    // Solicita o desligamento remoto.
    async desligar(req, res) {
        try {
            const comando = await comandoEquipamentoService.desligar(
                req.params.id,
                req.usuario
            );

            return res.status(202).json({
                sucesso: true,
                mensagem: "Solicitação de desligamento enviada.",
                dados: comando
            });

        } catch (erro) {
            console.error("[DESLIGAMENTO]", erro.message);

            return res.status(erro.statusCode || 500).json({
                sucesso: false,
                mensagem: erro.message
            });
        }
    }

    // Solicita autorização para religamento local.
    async religar(req, res) {

        try {

            const { inspecaoConfirmada } = req.body ?? {};

            const dados =
                await comandoEquipamentoService.autorizarReligamento(
                    req.params.id,
                    req.usuario,
                    inspecaoConfirmada
                );

            return res.status(202).json({
                sucesso: true,
                mensagem: "Autorização enviada. Aguarde a execução local.",
                dados
            });

        } catch (erro) {

            console.error("[RELIGAMENTO]", erro.message);

            return res.status(erro.statusCode || 500).json({
                sucesso: false,
                mensagem: erro.message
            });
        }
    }

    // Solicita autorização de religamento local.
    async autorizarReligamento(
        idEquipamento,
        usuario,
        inspecaoConfirmada
    ) {

        // Reutiliza todas as validações existentes.
        const dados = await this.validarReligamento(
            idEquipamento,
            usuario,
            inspecaoConfirmada
        );

        // Verifica a conexão MQTT.
        if (!mqttClient.connected) {
            throw criarErro("Broker MQTT indisponível.", 503);
        }

        // Busca o endereço MAC do dispositivo autorizado.
        const [dispositivos] = await pool.execute(`
        SELECT mac_address
        FROM tbl_dispositivo_iot
        WHERE id = ?
          AND id_empresa = ?
    `, [
            dados.id_dispositivo_iot,
            usuario.id_empresa
        ]);

        const dispositivo = dispositivos[0];

        // Valida o endereço MAC.
        if (
            !dispositivo ||
            !/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/i.test(
                dispositivo.mac_address
            )
        ) {
            throw criarErro("Dispositivo inválido.", 409);
        }

        // Monta o identificador do ESP32.
        const identificador = "ESP32-" +
            dispositivo.mac_address
                .replace(/:/g, "")
                .toUpperCase();

        // Define o tópico de comandos.
        const topico =
            `wattvision/dispositivos/${identificador}/comandos`;

        // Registra a solicitação de religamento.
        const idComando = await comandoRepository.criar({
            id_equipamento: dados.id_equipamento,
            id_dispositivo_iot: dados.id_dispositivo_iot,
            id_usuario: usuario.id,
            id_alerta: null,
            acao: "LIGAR"
        });

        // A mensagem autoriza o teste local.
        // Não deve energizar diretamente a GPIO.
        const mensagem = `AUTORIZAR_LIGAR:${idComando}`;

        try {

            await new Promise((resolve, reject) => {

                if (!mqttClient.connected) {
                    return reject(new Error("MQTT desconectado."));
                }

                mqttClient.publish(
                    topico,
                    mensagem,
                    {
                        qos: 1,
                        retain: false
                    },
                    erro => {
                        if (erro) return reject(erro);
                        resolve();
                    }
                );
            });

            console.log(
                `[COMANDO] ${mensagem} enviado para ${identificador}`
            );

            // Prazo para execução local do teste.
            setTimeout(async () => {

                try {
                    await comandoRepository.registrarFalha(idComando);
                } catch (erro) {
                    console.error("[RELIGAMENTO]", erro.message);
                }

            }, 60000);

            return await comandoRepository.buscarPorId(idComando);

        } catch (erro) {

            await comandoRepository.registrarFalha(idComando);

            throw criarErro(
                "Não foi possível enviar a autorização.",
                503
            );
        }
    }

    // Consulta a disponibilidade do religamento.
    async consultarReligamento(req, res) {
        try {
            const dados = await comandoEquipamentoService.consultarReligamento(
                req.params.id,
                req.usuario
            );

            return res.status(200).json({
                sucesso: true,
                dados
            });

        } catch (erro) {
            console.error("[CONSULTA RELIGAMENTO]", erro.message);

            return res.status(500).json({
                sucesso: false,
                mensagem: "Erro ao consultar religamento."
            });
        }
    }
}

// Exporta a instância com os três métodos.
export default new ComandoEquipamentoController();
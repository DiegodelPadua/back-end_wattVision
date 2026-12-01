import pool from "../config/database.js";
import mqttClient from "../mqtt/mqttClient.js";
import comandoRepository from "../database/monitoramento/comandoEquipamentoRepository.js";

// Prazo máximo para confirmação do desligamento.
const TEMPO_CONFIRMACAO = 15000;

// Prazo máximo para confirmação do religamento local.
const TEMPO_RELIGAMENTO = 60000;

// Cria erros com código HTTP.
function criarErro(mensagem, statusCode) {
    const erro = new Error(mensagem);
    erro.statusCode = statusCode;
    return erro;
}

class ComandoEquipamentoService {

    // ==========================================
    // DESLIGAMENTO REMOTO
    // ==========================================

    async desligar(idEquipamento, usuario) {

        idEquipamento = Number(idEquipamento);

        // Valida o identificador do equipamento.
        if (!Number.isSafeInteger(idEquipamento) || idEquipamento <= 0) {
            throw criarErro("Equipamento inválido.", 400);
        }

        // Somente administradores podem desligar equipamentos.
        if (
            !usuario ||
            String(usuario.perfil).toLowerCase() !== "administrador"
        ) {
            throw criarErro("Usuário sem permissão.", 403);
        }

        // Verifica a conexão MQTT.
        if (!mqttClient.connected) {
            throw criarErro("Broker MQTT indisponível.", 503);
        }

        // Busca o ESP32 vinculado ao equipamento.
        const [dispositivos] = await pool.execute(`
            SELECT DISTINCT
                d.id,
                d.mac_address,
                d.status,
                d.data_comunicacao,
                d.tx_interval_sec

            FROM tbl_equipamento e

            INNER JOIN tbl_setor s
                ON s.id = e.id_setor

            INNER JOIN tbl_local l
                ON l.id = s.id_local

            INNER JOIN tbl_ponto_medicao pm
                ON pm.id_equipamento = e.id

            INNER JOIN tbl_dispositivo_iot d
                ON d.id = pm.id_dispositivo_iot

            WHERE e.id = ?
            AND l.id_empresa = ?
            AND d.id_empresa = ?
            AND pm.status = 'Ativo'
        `, [
            idEquipamento,
            usuario.id_empresa,
            usuario.id_empresa
        ]);

        // Exige um único dispositivo vinculado.
        if (dispositivos.length !== 1) {
            throw criarErro(
                "O equipamento deve possuir exatamente um ESP32 vinculado.",
                409
            );
        }

        const dispositivo = dispositivos[0];

        // Consulta o último comando.
        const ultimoComando =
            await comandoRepository.buscarUltimoComando(idEquipamento);

        // Impede solicitações enquanto existe comando pendente.
        if (ultimoComando?.status === "Pendente") {
            throw criarErro(
                "Existe um comando aguardando confirmação.",
                409
            );
        }

        // Impede repetir um desligamento confirmado.
        if (
            ultimoComando?.acao === "DESLIGAR" &&
            ultimoComando?.status === "Confirmado" &&
            Number(ultimoComando.id_dispositivo_iot) === Number(dispositivo.id)
        ) {
            throw criarErro(
                "O último comando de desligamento já foi confirmado.",
                409
            );
        }

        // Busca alertas críticos ativos e medições recentes.
        const [alertas] = await pool.execute(`
            SELECT
                a.id,
                l.grandeza,
                l.operador,
                l.valor,
                m.tensao,
                m.corrente,
                m.potencia_ativa,
                m.energia_acumulada,
                m.frequencia,
                m.fator_potencia

            FROM tbl_alerta a

            INNER JOIN tbl_limite l
                ON l.id = a.id_limite

            INNER JOIN tbl_medicao origem
                ON origem.id = a.id_medicao

            INNER JOIN tbl_ponto_medicao pm
                ON pm.id = origem.id_ponto_medicao

            INNER JOIN tbl_pzem p
                ON p.id = origem.id_pzem
                AND p.id_ponto_medicao = pm.id

            INNER JOIN tbl_medicao m
                ON m.id = (
                    SELECT m2.id
                    FROM tbl_medicao m2
                    WHERE m2.id_pzem = p.id
                    AND m2.id_ponto_medicao = pm.id
                    ORDER BY m2.data_hora DESC, m2.id DESC
                    LIMIT 1
                )

            WHERE a.status = 'ativo'
            AND a.severidade = 'critico'
            AND l.severidade = 'critico'
            AND l.ativa = 1
            AND l.id_equipamento = ?
            AND a.id_dispositivo_iot = ?
            AND pm.id_equipamento = ?
            AND pm.id_dispositivo_iot = ?
            AND pm.status = 'Ativo'
            AND p.status = 'Ativo'

            AND (
                l.periodo_inicial IS NULL
                OR l.periodo_inicial <= CURDATE()
            )

            AND (
                l.periodo_final IS NULL
                OR l.periodo_final >= CURDATE()
            )

            AND m.data_hora BETWEEN
                DATE_SUB(NOW(), INTERVAL 90 SECOND)
                AND NOW()

            ORDER BY a.data_hora DESC, a.id DESC

        `, [
            idEquipamento,
            dispositivo.id,
            idEquipamento,
            dispositivo.id
        ]);

        // Verifica se a medição continua fora do limite.
        const alertaAtivo = alertas.find(alerta => {

            // Relaciona as grandezas às colunas do banco.
            const grandezas = {
                tensao: alerta.tensao,
                corrente: alerta.corrente,
                potencia: alerta.potencia_ativa,
                potencia_ativa: alerta.potencia_ativa,
                energia: alerta.energia_acumulada,
                energia_acumulada: alerta.energia_acumulada,
                frequencia: alerta.frequencia,
                fator_potencia: alerta.fator_potencia
            };

            const grandeza = String(alerta.grandeza)
                .trim()
                .toLowerCase();

            const valorMedido = grandezas[grandeza];

            // Valida os valores utilizados na comparação.
            if (valorMedido == null || alerta.valor == null) {
                return false;
            }

            const atual = Number(valorMedido);
            const limite = Number(alerta.valor);

            if (!Number.isFinite(atual) || !Number.isFinite(limite)) {
                return false;
            }

            // Aplica o operador configurado no limite.
            switch (alerta.operador) {
                case ">": return atual > limite;
                case "<": return atual < limite;
                case ">=": return atual >= limite;
                case "<=": return atual <= limite;
                case "=":
                case "==": return atual === limite;
                case "!=":
                case "<>": return atual !== limite;
                default: return false;
            }
        });

        // Impede desligamento sem alerta crítico válido.
        if (!alertaAtivo) {
            throw criarErro(
                "Desligamento permitido somente em condição de alerta ativo.",
                409
            );
        }

        // Verifica a comunicação recente do dispositivo.
        const ultimaComunicacao = new Date(
            dispositivo.data_comunicacao
        ).getTime();

        const intervalo = Number(dispositivo.tx_interval_sec) || 30;

        if (
            String(dispositivo.status).toLowerCase() !== "online" ||
            !dispositivo.data_comunicacao ||
            !Number.isFinite(ultimaComunicacao) ||
            ultimaComunicacao > Date.now() ||
            Date.now() - ultimaComunicacao > intervalo * 3000
        ) {
            throw criarErro("Dispositivo IoT offline.", 409);
        }

        // Valida o endereço MAC.
        if (!/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/i.test(
            dispositivo.mac_address
        )) {
            throw criarErro("Endereço MAC inválido.", 409);
        }

        // Monta o identificador do ESP32.
        const identificador = "ESP32-" +
            dispositivo.mac_address
                .replace(/:/g, "")
                .toUpperCase();

        // Define o tópico MQTT.
        const topico =
            `wattvision/dispositivos/${identificador}/comandos`;

        // Registra o comando no banco.
        const idComando = await comandoRepository.criar({
            id_equipamento: idEquipamento,
            id_dispositivo_iot: dispositivo.id,
            id_usuario: usuario.id,
            id_alerta: alertaAtivo.id,
            acao: "DESLIGAR"
        });

        const mensagem = `DESLIGAR:${idComando}`;

        // Registra falha se não houver confirmação.
        setTimeout(async () => {

            try {
                await comandoRepository.registrarFalha(idComando);
            } catch (erro) {
                console.error(
                    "[COMANDO] Erro ao atualizar status:",
                    erro.message
                );
            }

        }, TEMPO_CONFIRMACAO);

        try {

            // Publica o comando MQTT sem retenção.
            await new Promise((resolve, reject) => {

                if (!mqttClient.connected) {
                    return reject(
                        new Error("MQTT desconectado.")
                    );
                }

                mqttClient.publish(
                    topico,
                    mensagem,
                    {
                        qos: 1,
                        retain: false
                    },
                    (erro) => {
                        if (erro) return reject(erro);
                        resolve();
                    }
                );
            });

            console.log(
                `[COMANDO] ${mensagem} enviado para ${identificador}`
            );

            // Retorna o comando registrado.
            return await comandoRepository.buscarPorId(idComando);

        } catch (erro) {

            await comandoRepository.registrarFalha(idComando);

            throw criarErro(
                "Não foi possível publicar o comando MQTT.",
                503
            );
        }
    }

    // ==========================================
    // VALIDAÇÃO DO RELIGAMENTO
    // ==========================================

    async validarReligamento(
        idEquipamento,
        usuario,
        inspecaoConfirmada
    ) {

        idEquipamento = Number(idEquipamento);

        // Valida o identificador.
        if (!Number.isSafeInteger(idEquipamento) || idEquipamento <= 0) {
            throw criarErro("Equipamento inválido.", 400);
        }

        // Somente administradores podem autorizar.
        if (
            !usuario ||
            String(usuario.perfil).toLowerCase() !== "administrador"
        ) {
            throw criarErro("Usuário sem permissão.", 403);
        }

        // Exige confirmação da inspeção local.
        if (inspecaoConfirmada !== true) {
            throw criarErro(
                "Confirme a inspeção do equipamento.",
                409
            );
        }

        // Verifica o vínculo com a empresa e o dispositivo.
        const [dispositivos] = await pool.execute(`
            SELECT DISTINCT
                d.id,
                d.mac_address,
                d.status,
                d.data_comunicacao,
                d.tx_interval_sec

            FROM tbl_equipamento e

            INNER JOIN tbl_setor s
                ON s.id = e.id_setor

            INNER JOIN tbl_local l
                ON l.id = s.id_local

            INNER JOIN tbl_ponto_medicao pm
                ON pm.id_equipamento = e.id

            INNER JOIN tbl_dispositivo_iot d
                ON d.id = pm.id_dispositivo_iot

            WHERE e.id = ?
            AND l.id_empresa = ?
            AND d.id_empresa = ?
            AND pm.status = 'Ativo'

        `, [
            idEquipamento,
            usuario.id_empresa,
            usuario.id_empresa
        ]);

        // Exige um único dispositivo.
        if (dispositivos.length !== 1) {
            throw criarErro(
                "Vínculo do dispositivo inválido.",
                409
            );
        }

        const dispositivo = dispositivos[0];

        // Consulta o último comando.
        const ultimoComando =
            await comandoRepository.buscarUltimoComando(idEquipamento);

        // Exige um desligamento previamente confirmado.
        if (
            !ultimoComando ||
            ultimoComando.acao !== "DESLIGAR" ||
            ultimoComando.status !== "Confirmado" ||
            Number(ultimoComando.id_dispositivo_iot) !== Number(dispositivo.id)
        ) {
            throw criarErro(
                "Não existe desligamento confirmado para este dispositivo.",
                409
            );
        }

        // Verifica a comunicação recente do ESP32.
        const ultimaComunicacao =
            new Date(dispositivo.data_comunicacao).getTime();

        const intervalo = Number(dispositivo.tx_interval_sec) || 30;

        if (
            String(dispositivo.status).toLowerCase() !== "online" ||
            !dispositivo.data_comunicacao ||
            !Number.isFinite(ultimaComunicacao) ||
            ultimaComunicacao > Date.now() ||
            Date.now() - ultimaComunicacao > intervalo * 3000
        ) {
            throw criarErro("Dispositivo IoT offline.", 409);
        }

        // Retorna os dados da autorização lógica.
        return {
            id_equipamento: idEquipamento,
            id_dispositivo_iot: dispositivo.id,
            id_comando_desligamento: ultimoComando.id,
            inspecao_confirmada: true
        };
    }

    // ==========================================
    // AUTORIZAÇÃO DO RELIGAMENTO LOCAL
    // ==========================================

    async autorizarReligamento(
        idEquipamento,
        usuario,
        inspecaoConfirmada
    ) {

        // Executa as validações existentes.
        const dados = await this.validarReligamento(
            idEquipamento,
            usuario,
            inspecaoConfirmada
        );

        // Verifica a conexão MQTT.
        if (!mqttClient.connected) {
            throw criarErro(
                "Broker MQTT indisponível.",
                503
            );
        }

        // Busca o endereço MAC do dispositivo.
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

        // Valida o dispositivo e seu endereço MAC.
        if (
            !dispositivo ||
            !/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/i.test(
                dispositivo.mac_address
            )
        ) {
            throw criarErro("Dispositivo inválido.", 409);
        }

        // Monta o identificador utilizado pelo ESP32.
        const identificador = "ESP32-" +
            dispositivo.mac_address
                .replace(/:/g, "")
                .toUpperCase();

        // Define o tópico MQTT.
        const topico =
            `wattvision/dispositivos/${identificador}/comandos`;

        // Registra o comando de religamento.
        const idComando = await comandoRepository.criar({
            id_equipamento: dados.id_equipamento,
            id_dispositivo_iot: dados.id_dispositivo_iot,
            id_usuario: usuario.id,
            id_alerta: null,
            acao: "LIGAR"
        });

        // Autoriza somente o acionamento local de bancada.
        // Não energiza diretamente a saída do ESP32.
        const mensagem = `LIGAR:${idComando}`;

        try {

            // Publica a autorização MQTT.
            await new Promise((resolve, reject) => {

                if (!mqttClient.connected) {
                    return reject(
                        new Error("MQTT desconectado.")
                    );
                }

                mqttClient.publish(
                    topico,
                    mensagem,
                    {
                        qos: 1,
                        retain: false
                    },
                    (erro) => {

                        if (erro) {
                            return reject(erro);
                        }

                        resolve();
                    }
                );
            });

            console.log(
                `[COMANDO] ${mensagem} enviado para ${identificador}`
            );

            // Define o prazo para confirmação local.
            setTimeout(async () => {

                try {

                    await comandoRepository.registrarFalha(
                        idComando
                    );

                } catch (erro) {

                    console.error(
                        "[RELIGAMENTO] Erro ao atualizar status:",
                        erro.message
                    );
                }

            }, TEMPO_RELIGAMENTO);

            // Retorna o comando registrado.
            return await comandoRepository.buscarPorId(idComando);

        } catch (erro) {

            // Registra falha de comunicação.
            await comandoRepository.registrarFalha(idComando);

            throw criarErro(
                "Não foi possível enviar a autorização.",
                503
            );
        }
    }

    // ==========================================
    // CONSULTA DE DISPONIBILIDADE DOS COMANDOS
    // ==========================================

    async consultarReligamento(idEquipamento, usuario) {

        idEquipamento = Number(idEquipamento);

        // Valida o equipamento e a permissão.
        if (
            !Number.isSafeInteger(idEquipamento) ||
            idEquipamento <= 0 ||
            !usuario ||
            String(usuario.perfil).toLowerCase() !== "administrador"
        ) {
            return {
                pode_religar: false,
                bloqueia_desligamento: true
            };
        }

        // Verifica se o equipamento pertence à empresa.
        const [equipamentos] = await pool.execute(`
            SELECT e.id

            FROM tbl_equipamento e

            INNER JOIN tbl_setor s
                ON s.id = e.id_setor

            INNER JOIN tbl_local l
                ON l.id = s.id_local

            WHERE e.id = ?
            AND l.id_empresa = ?

        `, [
            idEquipamento,
            usuario.id_empresa
        ]);

        if (equipamentos.length !== 1) {
            return {
                pode_religar: false,
                bloqueia_desligamento: true
            };
        }

        // Consulta o último comando registrado.
        const ultimoComando =
            await comandoRepository.buscarUltimoComando(idEquipamento);

        // Bloqueia desligamentos repetidos ou comandos pendentes.
        const bloqueiaDesligamento =
            ultimoComando?.status === "Pendente" ||
            (
                ultimoComando?.acao === "DESLIGAR" &&
                ultimoComando?.status === "Confirmado"
            );

        let podeReligar = false;

        try {

            // Verifica a disponibilidade preliminar do religamento.
            await this.validarReligamento(
                idEquipamento,
                usuario,
                true
            );

            podeReligar = true;

        } catch (erro) {

            if (![400, 403, 409].includes(erro.statusCode)) {
                throw erro;
            }
        }

        // Retorna as informações utilizadas pelo frontend.
        return {
            pode_religar: podeReligar,
            bloqueia_desligamento: bloqueiaDesligamento,
            ultimo_comando: ultimoComando?.acao ?? null,
            status_comando: ultimoComando?.status ?? null
        };
    }
}

// Exporta a instância do serviço.
export default new ComandoEquipamentoService();
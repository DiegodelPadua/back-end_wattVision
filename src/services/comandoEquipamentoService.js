
import pool from "../config/database.js";
import mqttClient from "../mqtt/mqttClient.js";
import comandoRepository from "../database/monitoramento/comandoEquipamentoRepository.js";

// Prazo máximo para receber a confirmação do ESP32.
const TEMPO_CONFIRMACAO = 15000;

// Cria erros com código HTTP.
function criarErro(mensagem, statusCode) {
    const erro = new Error(mensagem);
    erro.statusCode = statusCode;
    return erro;
}

class ComandoEquipamentoService {

    // Solicita o desligamento remoto de um equipamento.
    async desligar(idEquipamento, usuario) {

        idEquipamento = Number(idEquipamento);

        // Valida o identificador do equipamento.
        if (!Number.isSafeInteger(idEquipamento) || idEquipamento <= 0) {
            throw criarErro("Equipamento inválido.", 400);
        }

        // Nesta primeira versão, somente administradores
        // podem executar comandos de desligamento.
        if (
            !usuario ||
            String(usuario.perfil).toLowerCase() !== "administrador"
        ) {
            throw criarErro("Usuário sem permissão.", 403);
        }

        // Verifica se existe conexão com o broker MQTT.
        if (!mqttClient.connected) {
            throw criarErro("Broker MQTT indisponível.", 503);
        }

        // Busca o ESP32 associado diretamente ao equipamento.
        // Também verifica se pertence à empresa do usuário.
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

        // Impede comandos sem um destino claramente identificado.
        if (dispositivos.length !== 1) {
            throw criarErro(
                "O equipamento deve possuir exatamente um ESP32 vinculado.",
                409
            );
        }

        const dispositivo = dispositivos[0];

        // Busca alertas ativos associados ao equipamento e ao ESP32.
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

        // Verifica se a medição atual permanece fora do limite.
        const alertaAtivo = alertas.find(alerta => {

            // Relaciona as grandezas às colunas de medição.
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

            // Bloqueia grandezas desconhecidas ou valores ausentes.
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

        // Bloqueia o desligamento sem uma condição de alerta válida.
        if (!alertaAtivo) {
            throw criarErro(
                "Desligamento permitido somente em condição de alerta ativo.",
                409
            );
        }

        // Verifica se a comunicação do dispositivo é recente.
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

        // Valida o endereço MAC antes de montar o tópico.
        if (!/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/i.test(
            dispositivo.mac_address
        )) {
            throw criarErro("Endereço MAC inválido.", 409);
        }

        // Monta o identificador utilizado pelo firmware.
        const identificador = "ESP32-" +
            dispositivo.mac_address
                .replace(/:/g, "")
                .toUpperCase();

        // Define o tópico exclusivo do dispositivo.
        const topico =
            `wattvision/dispositivos/${identificador}/comandos`;

        // Registra o comando antes de realizar a publicação.
        const idComando = await comandoRepository.criar({
            id_equipamento: idEquipamento,
            id_dispositivo_iot: dispositivo.id,
            id_usuario: usuario.id,
            // Registra o alerta que autorizou o desligamento.
            id_alerta: alertaAtivo.id
        });

        // Utiliza o formato já validado no firmware.
        const mensagem = `DESLIGAR:${idComando}`;

        // Define um prazo para a confirmação.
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

            // Publica sem retenção para evitar comandos antigos.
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

            // Retorna o estado registrado no banco.
            return await comandoRepository.buscarPorId(idComando);

        } catch (erro) {

            // Registra falha caso a publicação apresente erro.
            await comandoRepository.registrarFalha(idComando);

            throw criarErro(
                "Não foi possível publicar o comando MQTT.",
                503
            );
        }
    }
}

// Exporta a instância do serviço.
export default new ComandoEquipamentoService();

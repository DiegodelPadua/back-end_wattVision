
import pool from "../../config/database.js";

// Registra os comandos de desligamento no banco de dados.
class ComandoEquipamentoRepository {

    // Cria um comando com status inicial Pendente.
    // Registra comandos de desligamento ou religamento.
    async criar(dados) {

        // Mantém DESLIGAR como ação padrão para compatibilidade.
        const acao = dados.acao ?? "DESLIGAR";

        // Valida a ação solicitada.
        if (!["DESLIGAR", "LIGAR"].includes(acao)) {
            throw new Error("Ação de comando inválida.");
        }

        const [resultado] = await pool.execute(`
        INSERT INTO tbl_comando_equipamento (
            id_equipamento,
            id_dispositivo_iot,
            id_usuario,
            id_alerta,
            acao,
            status
        )
        VALUES (?, ?, ?, ?, ?, 'Pendente')
    `, [
            dados.id_equipamento,
            dados.id_dispositivo_iot,
            dados.id_usuario,
            dados.id_alerta ?? null,
            acao
        ]);


        return resultado.insertId;
    }

    // Busca o último comando registrado para o equipamento.
    async buscarUltimoComando(idEquipamento) {

        const [registros] = await pool.execute(`
        SELECT *
        FROM tbl_comando_equipamento
        WHERE id_equipamento = ?
        ORDER BY id DESC
        LIMIT 1
    `, [idEquipamento]);

        return registros[0] ?? null;
    }

    // Busca um comando pelo seu identificador.
    async buscarPorId(id) {

        const [rows] = await pool.execute(
            `SELECT *
             FROM tbl_comando_equipamento
             WHERE id = ?`,
            [id]
        );

        return rows[0] || null;
    }

    // Confirma a execução informada pelo ESP32.
    async confirmar(id, idDispositivo) {

        const [resultado] = await pool.execute(
            `UPDATE tbl_comando_equipamento
             SET status = 'Confirmado',
                 data_confirmacao = NOW()
             WHERE id = ?
             AND id_dispositivo_iot = ?
             AND status = 'Pendente'`,
            [id, idDispositivo]
        );

        return resultado.affectedRows;
    }

    // Registra falha no envio ou ausência de confirmação.
    async registrarFalha(id) {

        const [resultado] = await pool.execute(
            `UPDATE tbl_comando_equipamento
             SET status = 'Falha'
             WHERE id = ?
             AND status = 'Pendente'`,
            [id]
        );

        return resultado.affectedRows;
    }

    // Lista o histórico de comandos de um equipamento.
    async listarPorEquipamento(idEquipamento) {

        const [rows] = await pool.execute(
            `SELECT *
             FROM tbl_comando_equipamento
             WHERE id_equipamento = ?
             ORDER BY data_solicitacao DESC, id DESC`,
            [idEquipamento]
        );

        return rows;
    }
}

// Disponibiliza o repository para a camada de serviço.
export default new ComandoEquipamentoRepository();

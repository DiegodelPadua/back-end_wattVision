
import comandoEquipamentoService from "../services/comandoEquipamentoService.js";

// Controller responsável pelos comandos de equipamentos.
class ComandoEquipamentoController {

    // Recebe a solicitação de desligamento remoto.
    async desligar(req, res) {

        try {

            // Identifica o equipamento pela URL.
            const { id } = req.params;

            // Obtém o usuário autenticado pelo middleware.
            const usuario = req.usuario;

            // Encaminha a solicitação ao Service.
            const comando = await comandoEquipamentoService.desligar(
                id,
                usuario
            );

            // Retorna o comando registrado no banco.
            return res.status(202).json({
                sucesso: true,
                mensagem: "Solicitação de desligamento enviada.",
                dados: comando
            });

        } catch (erro) {

            // Registra o erro no terminal do backend.
            console.error(
                "[COMANDO EQUIPAMENTO]",
                erro.message
            );

            // Retorna o código HTTP correspondente ao erro.
            return res.status(erro.statusCode || 500).json({
                sucesso: false,
                mensagem: erro.statusCode
                    ? erro.message
                    : "Erro interno ao solicitar desligamento."
            });
        }
    }
}

// Exporta a instância do Controller.
export default new ComandoEquipamentoController();

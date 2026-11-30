
import { Router } from "express";
import comandoEquipamentoController from "../controllers/comandoEquipamentoController.js";
import authMiddleware from "../middlewares/authMiddleware.js";

// Inicializa o roteador de comandos.
const router = Router();

// ==========================================
// DESLIGAMENTO REMOTO DE EQUIPAMENTO
// ==========================================

// Exige autenticação do usuário.
// A permissão de administrador é validada no Service.
router.post(
    "/:id/desligar",
    authMiddleware,
    comandoEquipamentoController.desligar
);

// Exporta as rotas para o roteador principal.
export default router;

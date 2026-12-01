import { Router } from "express";

import comandoEquipamentoController
    from "../controllers/comandoEquipamentoController.js";

import authMiddleware
    from "../middlewares/authMiddleware.js";

const router = Router();

// Solicita o desligamento remoto.
router.post(
    "/:id/desligar",
    authMiddleware,
    comandoEquipamentoController.desligar
);

// Solicita autorização de religamento.
router.post(
    "/:id/religar",
    authMiddleware,
    comandoEquipamentoController.religar
);

// Consulta a disponibilidade do religamento.
router.get(
    "/:id/religamento",
    authMiddleware,
    comandoEquipamentoController.consultarReligamento
);

// Exporta as rotas.
export default router;
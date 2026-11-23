
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import crypto from "crypto";

import usuarioRepository from "../database/monitoramento/usuarioRepository.js";
import emailService from "./emailService.js";

const codigosRedefinicao = new Map();

// ==========================================
// WATT VISION - SERVICE DE AUTENTICAÇÃO
// ==========================================
//
// Responsável por:
// - Validar e-mail e senha;
// - Consultar o usuário cadastrado;
// - Comparar a senha com o hash bcrypt;
// - Verificar se o usuário está ativo;
// - Gerar um token JWT;
// - Registrar o último acesso.
// ==========================================

class AuthService {

    validarSenhaRedefinicao(senha) {
        if (typeof senha !== "string" || senha.length < 8 || senha.length > 72) {
            throw this.criarErro("A senha deve conter entre 8 e 72 caracteres.");
        }

        return senha;
    }

    // ======================================
    // PADRONIZAR ERROS
    // ======================================
    criarErro(mensagem, status = 400) {
        const erro = new Error(mensagem);
        erro.status = status;
        return erro;
    }

    // ======================================
    // LOGIN DO USUÁRIO
    // ======================================
    async login(dados) {

        // Verifica se os dados foram enviados.
        if (
            !dados ||
            typeof dados !== "object" ||
            Array.isArray(dados)
        ) {
            throw this.criarErro(
                "Informe o e-mail e a senha."
            );
        }

        const { email, senha } = dados;

        // Valida o e-mail.
        if (
            typeof email !== "string" ||
            !email.trim()
        ) {
            throw this.criarErro(
                "E-mail obrigatório."
            );
        }

        // Valida a senha.
        if (
            typeof senha !== "string" ||
            !senha
        ) {
            throw this.criarErro(
                "Senha obrigatória."
            );
        }

        const emailFormatado = email.trim().toLowerCase();

        // Consulta o usuário no banco.
        // Este método retorna o hash da senha
        // exclusivamente para autenticação.
        const usuario =
            await usuarioRepository.buscarCredenciaisPorEmail(
                emailFormatado
            );

        // Mensagem genérica para não revelar
        // se determinado e-mail está cadastrado.
        if (!usuario) {
            throw this.criarErro(
                "E-mail ou senha inválidos.",
                401
            );
        }

        // Compara a senha informada com
        // o hash armazenado no MySQL.
        const senhaCorreta = await bcrypt.compare(
            senha,
            usuario.senha
        );

        if (!senhaCorreta) {
            throw this.criarErro(
                "E-mail ou senha inválidos.",
                401
            );
        }

        // Impede o login de contas inativas.
        if (usuario.status !== "Ativo") {
            throw this.criarErro(
                "Usuário inativo. Acesso não permitido.",
                403
            );
        }

        // Verifica se a chave JWT está configurada.
        const chaveJwt = process.env.JWT_SECRET;

        if (!chaveJwt || chaveJwt.length < 32) {
            throw this.criarErro(
                "Configuração de autenticação indisponível.",
                500
            );
        }

        // Gera um token com os dados mínimos
        // necessários para identificar o usuário.
        const token = jwt.sign(
            {
                id: usuario.id,
                id_empresa: usuario.id_empresa,
                perfil: usuario.perfil
            },
            chaveJwt,
            {
                expiresIn: process.env.JWT_EXPIRES_IN || "8h",
                algorithm: "HS256"
            }
        );

        // Registra a data e hora do login.
        await usuarioRepository.registrarUltimoAcesso(
            usuario.id
        );

        // Retorna os dados públicos e o token.
        // A senha nunca é devolvida.
        return {
            token,
            tipo: "Bearer",
            usuario: {
                id: usuario.id,
                id_empresa: usuario.id_empresa,
                nome: usuario.nome,
                email: usuario.email,
                perfil: usuario.perfil,
                status: usuario.status
            }
        };
    }

    async solicitarRedefinicao(email) {
        if (typeof email !== "string" || !email.trim()) {
            throw this.criarErro("E-mail obrigatório.");
        }

        const emailFormatado = email.trim().toLowerCase();
        const usuario = await usuarioRepository.buscarPorEmail(emailFormatado);

        if (usuario?.status === "Ativo") {
            const codigo = String(crypto.randomInt(100000, 1000000));
            const codigoHash = await bcrypt.hash(codigo, 10);
            codigosRedefinicao.set(emailFormatado, {
                idUsuario: usuario.id,
                codigoHash,
                expiraEm: Date.now() + 15 * 60 * 1000
            });

            await emailService.enviarCodigoRedefinicao({
                destinatario: usuario.email,
                nome: usuario.nome,
                codigo
            });
        }

        return "Se o e-mail estiver cadastrado, você receberá um código para redefinir a senha.";
    }

    async redefinirSenhaComCodigo(email, codigo, novaSenha) {
        if (typeof email !== "string" || !email.trim()) {
            throw this.criarErro("E-mail obrigatório.");
        }

        if (typeof codigo !== "string" || !/^\d{6}$/.test(codigo.trim())) {
            throw this.criarErro("Informe o código de 6 dígitos recebido por e-mail.");
        }

        const senhaValidada = this.validarSenhaRedefinicao(novaSenha);
        const emailFormatado = email.trim().toLowerCase();
        const recuperacao = codigosRedefinicao.get(emailFormatado);

        if (!recuperacao || recuperacao.expiraEm < Date.now()) {
            codigosRedefinicao.delete(emailFormatado);
            throw this.criarErro("O código é inválido ou expirou.", 401);
        }

        const codigoCorreto = await bcrypt.compare(codigo.trim(), recuperacao.codigoHash);
        if (!codigoCorreto) {
            throw this.criarErro("O código informado está incorreto.", 401);
        }

        const usuario = await usuarioRepository.buscarPorId(recuperacao.idUsuario);
        if (!usuario || usuario.status !== "Ativo") {
            throw this.criarErro("Usuário não encontrado ou inativo.", 404);
        }

        const senhaHash = await bcrypt.hash(senhaValidada, 12);
        await usuarioRepository.atualizarSenha(usuario.id, senhaHash);
        codigosRedefinicao.delete(emailFormatado);
    }

    async redefinirSenhaComToken(token, novaSenha) {
        if (typeof token !== "string" || !token) {
            throw this.criarErro("Token de redefinição inválido.", 400);
        }

        const senhaValidada = this.validarSenhaRedefinicao(novaSenha);
        const chaveJwt = process.env.JWT_SECRET;

        if (!chaveJwt || chaveJwt.length < 32) {
            throw this.criarErro("Configuração de autenticação indisponível.", 500);
        }

        let dadosToken;
        try {
            dadosToken = jwt.verify(token, chaveJwt, { algorithms: ["HS256"] });
        } catch {
            throw this.criarErro("O link de redefinição é inválido ou expirou.", 401);
        }

        if (dadosToken.finalidade !== "redefinicao_senha") {
            throw this.criarErro("Token de redefinição inválido.", 401);
        }

        const usuario = await usuarioRepository.buscarPorId(dadosToken.id);
        if (!usuario || usuario.status !== "Ativo") {
            throw this.criarErro("Usuário não encontrado ou inativo.", 404);
        }

        const senhaHash = await bcrypt.hash(senhaValidada, 12);
        await usuarioRepository.atualizarSenha(usuario.id, senhaHash);
    }
}

export default new AuthService();

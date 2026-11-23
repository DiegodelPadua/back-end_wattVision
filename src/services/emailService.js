import nodemailer from "nodemailer";

function obterTransportador() {
    const obrigatorias = [
        "SMTP_HOST",
        "SMTP_PORT",
        "SMTP_USER",
        "SMTP_PASSWORD"
    ];

    const ausentes = obrigatorias.filter((nome) => !process.env[nome]);
    if (ausentes.length > 0) {
        const erro = new Error(
            `SMTP não configurado. Variáveis ausentes: ${ausentes.join(", ")}.`
        );
        erro.status = 503;
        throw erro;
    }

    return nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT),
        secure: String(process.env.SMTP_SECURE).toLowerCase() === "true",
        auth: {
            user: process.env.SMTP_USER,
            pass: process.env.SMTP_PASSWORD
        }
    });
}

class EmailService {
    async enviarCodigoRedefinicao({ destinatario, nome, codigo }) {
        const transportador = obterTransportador();

        await transportador.sendMail({
            from: process.env.SMTP_FROM || process.env.SMTP_USER,
            to: destinatario,
            subject: "Código para redefinir sua senha — Watt Vision",
            text: [
                `Olá, ${nome || "usuário"}.`,
                "",
                `Seu código de redefinição de senha é: ${codigo}`,
                "Este código expira em 15 minutos e pode ser usado uma única vez.",
                "Se você não solicitou essa alteração, ignore este e-mail."
            ].join("\n"),
            html: `
                <p>Olá, ${nome || "usuário"}.</p>
                <p>Seu código de redefinição de senha é:</p>
                <p style="font-size: 28px; font-weight: 700; letter-spacing: 6px;">${codigo}</p>
                <p>Este código expira em 15 minutos e pode ser usado uma única vez.</p>
                <p>Se você não solicitou essa alteração, ignore este e-mail.</p>
            `
        });
    }

    async enviarLinkRedefinicao({ destinatario, nome, link }) {
        const transportador = obterTransportador();

        await transportador.sendMail({
            from: process.env.SMTP_FROM || process.env.SMTP_USER,
            to: destinatario,
            subject: "Redefinição de senha — Watt Vision",
            text: [
                `Olá, ${nome || "usuário"}.`,
                "",
                "Recebemos uma solicitação para redefinir sua senha.",
                `Acesse o link para continuar: ${link}`,
                "",
                "Este link expira em 15 minutos. Se você não solicitou a alteração, ignore este e-mail."
            ].join("\\n"),
            html: `
                <p>Olá, ${nome || "usuário"}.</p>
                <p>Recebemos uma solicitação para redefinir sua senha.</p>
                <p><a href="${link}">Redefinir minha senha</a></p>
                <p>Este link expira em 15 minutos. Se você não solicitou a alteração, ignore este e-mail.</p>
            `
        });
    }
}

export default new EmailService();

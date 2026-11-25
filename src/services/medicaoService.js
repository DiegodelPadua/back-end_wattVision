
import medicaoRepository from "../database/monitoramento/medicaoRepository.js";

// ==========================================
// WATT VISION - SERVICE DE MEDIÇÕES
// ==========================================
// Centraliza as regras de negócio das
// medições elétricas recebidas pela API.
//
// Preserva os métodos utilizados pelo
// Controller e pelo dashboard.
//
// Não executa SQL diretamente.
// O acesso ao MySQL fica no Repository.

// ==========================================
// CRIAR ERRO COM STATUS HTTP
// ==========================================

function criarErro(mensagem, status = 400) {
    const erro = new Error(mensagem);
    erro.status = status;
    return erro;
}

// ==========================================
// VALIDAR IDENTIFICADOR
// ==========================================
// Aceita apenas inteiros positivos.

function validarId(valor, campo = "ID") {
    if (
        valor === null ||
        valor === undefined ||
        typeof valor === "boolean" ||
        (typeof valor === "string" && !valor.trim())
    ) {
        throw criarErro(`${campo} inválido.`);
    }

    const id = Number(valor);

    if (!Number.isSafeInteger(id) || id <= 0) {
        throw criarErro(`${campo} inválido.`);
    }

    return id;
}

// ==========================================
// VALIDAR GRANDEZA ELÉTRICA
// ==========================================
// Evita NaN, Infinity, números negativos,
// valores vazios e dados incompatíveis.
//
// Os valores numéricos são normalizados
// antes de serem enviados ao Repository.

function validarGrandeza(valor, campo, minimo, maximo) {
    if (
        valor === null ||
        valor === undefined ||
        typeof valor === "boolean" ||
        (typeof valor === "string" && !valor.trim())
    ) {
        throw criarErro(`${campo} é obrigatório.`);
    }

    const numero = Number(valor);

    if (
        !Number.isFinite(numero) ||
        numero < minimo ||
        numero > maximo
    ) {
        throw criarErro(
            `${campo} deve estar entre ${minimo} e ${maximo}.`
        );
    }

    return numero;
}

// ==========================================
// VALIDAR DATA CALENDÁRIO
// ==========================================
// Verifica datas no formato YYYY-MM-DD,
// inclusive meses e anos bissextos.

function validarData(valor) {
    if (
        typeof valor !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(valor)
    ) {
        return false;
    }

    const [ano, mes, dia] = valor.split("-").map(Number);

    const data = new Date(
        Date.UTC(ano, mes - 1, dia)
    );

    return (
        data.getUTCFullYear() === ano &&
        data.getUTCMonth() === mes - 1 &&
        data.getUTCDate() === dia
    );
}

// ==========================================
// VALIDAR DATA E HORA DA MEDIÇÃO
// ==========================================
// Formato aceito:
// YYYY-MM-DD HH:mm:ss
//
// Preserva a data informada, sem aplicar
// conversões automáticas de fuso horário.

function validarDataHora(valor) {
    if (typeof valor !== "string") {
        throw criarErro(
            "data_hora deve utilizar YYYY-MM-DD HH:mm:ss."
        );
    }

    const formato =
        /^(\d{4}-\d{2}-\d{2}) (\d{2}):(\d{2}):(\d{2})$/;

    const partes = valor.match(formato);

    if (!partes) {
        throw criarErro(
            "data_hora deve utilizar YYYY-MM-DD HH:mm:ss."
        );
    }

    const [, data, hora, minuto, segundo] = partes;

    if (
        !validarData(data) ||
        Number(hora) > 23 ||
        Number(minuto) > 59 ||
        Number(segundo) > 59
    ) {
        throw criarErro("Data e hora da medição inválidas.");
    }

    return valor;
}

// ==========================================
// SERVICE - MEDIÇÕES
// ==========================================

class MedicaoService {

    // ======================================
    // LISTAR TODAS AS MEDIÇÕES
    // ======================================

    async listarTodas() {
        return await medicaoRepository.listarTodas();
    }

    // ======================================
    // CADASTRAR NOVA MEDIÇÃO
    // ======================================
    // Recebe os dados elétricos e identifica
    // automaticamente o ponto de medição
    // associado ao sensor PZEM.
    //
    // Não permite que o cliente escolha
    // arbitrariamente id_ponto_medicao.

    async criar(dados) {
        if (
            !dados ||
            typeof dados !== "object" ||
            Array.isArray(dados)
        ) {
            throw criarErro("Dados da medição inválidos.");
        }

        // ==================================
        // VALIDAR IDENTIFICAÇÃO E DATA
        // ==================================

        const idPzem = validarId(
            dados.id_pzem,
            "ID do PZEM"
        );

        const dataHora = validarDataHora(
            dados.data_hora
        );

        // ==================================
        // VALIDAR GRANDEZAS ELÉTRICAS
        // ==================================
        // Os limites abaixo são regras de
        // aplicação, não uma confirmação dos
        // limites físicos do sensor instalado.
        //
        // Devem ser compatibilizados com
        // o modelo e a instalação reais.

        const tensao = validarGrandeza(
            dados.tensao,
            "Tensão",
            0,
            1000
        );

        const corrente = validarGrandeza(
            dados.corrente,
            "Corrente",
            0,
            1000
        );

        const potenciaAtiva = validarGrandeza(
            dados.potencia_ativa,
            "Potência ativa",
            0,
            1000000
        );

        const energiaAcumulada = validarGrandeza(
            dados.energia_acumulada,
            "Energia acumulada",
            0,
            1000000000
        );

        const frequencia = validarGrandeza(
            dados.frequencia,
            "Frequência",
            0,
            1000
        );

        const fatorPotencia = validarGrandeza(
            dados.fator_potencia,
            "Fator de potência",
            0,
            1
        );

        // ==================================
        // CONSULTAR SENSOR E RELACIONAMENTOS
        // ==================================
        // O Repository retorna o sensor,
        // seu ponto e o dispositivo IoT.

        const pzem =
            await medicaoRepository.buscarPzemPorId(
                idPzem
            );

        if (!pzem) {
            throw criarErro(
                "PZEM não encontrado ou com relacionamento inválido.",
                404
            );
        }

        // ==================================
        // VALIDAR STATUS DO SENSOR
        // ==================================
        // Não aceita novas leituras quando
        // o sensor está administrativamente
        // inativo.

        if (pzem.status !== "Ativo") {
            throw criarErro(
                "Não é permitido registrar medições de um PZEM inativo.",
                409
            );
        }

        // ==================================
        // VALIDAR STATUS DO PONTO
        // ==================================

        if (pzem.status_ponto_medicao !== "Ativo") {
            throw criarErro(
                "Não é permitido registrar medições em um ponto inativo.",
                409
            );
        }

        // ==================================
        // RESOLVER O PONTO DE MEDIÇÃO
        // ==================================
        // O vínculo é obtido do MySQL.
        //
        // Não é necessário realizar outra
        // consulta porque buscarPzemPorId()
        // já retorna id_ponto_medicao.

        const idPontoMedicao = validarId(
            pzem.id_ponto_medicao,
            "ID do ponto de medição"
        );


        // ==================================
        // MONTAR OBJETO PARA O REPOSITORY
        // ==================================
        // Converte os nomes das variáveis
        // JavaScript para os nomes das colunas
        // utilizadas no banco de dados MySQL.
        //
        // fatorPotencia é a variável validada.
        // fator_potencia é a coluna do MySQL.

        const medicao = {
            id_pzem: idPzem,
            id_ponto_medicao: idPontoMedicao,
            data_hora: dataHora,
            tensao,
            corrente,
            potencia_ativa: potenciaAtiva,
            energia_acumulada: energiaAcumulada,
            frequencia,
            fator_potencia: fatorPotencia
        };

        // ==================================
        // GRAVAR MEDIÇÃO NO MYSQL
        // ==================================
        // Envia os dados validados para
        // o Repository realizar o INSERT.

        return await medicaoRepository.criar(medicao);

    }

    // ======================================
    // BUSCAR ÚLTIMA MEDIÇÃO
    // ======================================

    async buscarUltima() {
        return await medicaoRepository.buscarUltima();
    }

    // ======================================
    // PREPARAR RESUMO PARA O DASHBOARD
    // ======================================
    // Mantém o formato de retorno utilizado
    // pelo dashboard existente.

    async obterResumo() {
        const medicao =
            await medicaoRepository.buscarUltima();

        if (!medicao) {
            return null;
        }

        return {
            id_medicao: medicao.id,
            id_pzem: medicao.id_pzem,
            id_ponto_medicao: medicao.id_ponto_medicao,
            data_hora: medicao.data_hora,
            tensao: Number(medicao.tensao),
            corrente: Number(medicao.corrente),
            potencia_ativa: Number(medicao.potencia_ativa),
            energia_acumulada: Number(medicao.energia_acumulada),
            frequencia: Number(medicao.frequencia),
            fator_potencia: Number(medicao.fator_potencia)
        };
    }

    // ======================================
    // CONSULTAR SÉRIE TEMPORAL
    // ======================================
    // Permite consultar até 30 dias de histórico.

    async obterSerieTemporal(idPzem, horas = 24, filtros = {}) {
        const id = validarId(
            idPzem,
            "ID do PZEM"
        );

        const periodo = Number(horas);

        if (
            horas === null ||
            typeof horas === "boolean" ||
            (typeof horas === "string" && !horas.trim()) ||
            !Number.isInteger(periodo) ||
            periodo < 1 ||
            periodo > 720
        ) {
            throw criarErro(
                "O período deve estar entre 1 e 720 horas."
            );
        }

        return await medicaoRepository.obterSerieTemporal(
            id,
            periodo,
            filtros
        );
    }

    // ======================================
    // BUSCAR ÚLTIMAS MEDIÇÕES POR PONTO
    // ======================================
    // Retorna a última leitura de cada PZEM
    // registrada no ponto solicitado.

    async buscarUltimasPorPonto(idPonto) {
        const id = validarId(
            idPonto,
            "ID do ponto de medição"
        );

        return await medicaoRepository.buscarUltimasPorPonto(
            id
        );
    }

    // ======================================
    // CALCULAR CONSUMO E CUSTO
    // ======================================
    // Calcula o consumo a partir da diferença
    // entre leituras de energia acumulada.
    //
    // Não soma os valores acumulados.
    // Soma apenas os incrementos entre
    // leituras consecutivas.
    //
    // Preserva o comportamento original
    // diante de redução do contador.

    async calcularConsumo(idPzem, inicio, fim) {
        const id = validarId(
            idPzem,
            "ID do PZEM"
        );

        // ==================================
        // VALIDAR PERÍODO
        // ==================================

        if (
            !validarData(inicio) ||
            !validarData(fim) ||
            inicio > fim
        ) {
            throw criarErro(
                "Informe datas válidas no formato YYYY-MM-DD."
            );
        }

        // ==================================
        // VERIFICAR EXISTÊNCIA DO SENSOR
        // ==================================

        const pzem =
            await medicaoRepository.buscarPzemPorId(id);

        if (!pzem) {
            throw criarErro(
                "PZEM não encontrado.",
                404
            );
        }

        // ==================================
        // CONSULTAR LEITURAS DO PERÍODO
        // ==================================

        const medicoes =
            await medicaoRepository.buscarMedicoesParaConsumo(
                id,
                inicio,
                fim
            );

        // Mantém o retorno original quando
        // existem menos de duas leituras.

        if (medicoes.length < 2) {
            return {
                id_pzem: id,
                inicio,
                fim,
                quantidade_medicoes: medicoes.length,
                consumo_kwh: null,
                custo_estimado: null,
                mensagem:
                    "Medições insuficientes para calcular o consumo."
            };
        }

        // ==================================
        // CALCULAR CONSUMO ACUMULADO
        // ==================================

        let consumo = 0;

        for (let i = 1; i < medicoes.length; i++) {
            const anterior = Number(
                medicoes[i - 1].energia_acumulada
            );

            const atual = Number(
                medicoes[i].energia_acumulada
            );

            if (
                !Number.isFinite(anterior) ||
                !Number.isFinite(atual) ||
                anterior < 0 ||
                atual < 0
            ) {
                throw criarErro(
                    "Foram encontradas leituras de energia inválidas.",
                    422
                );
            }

            const diferenca = atual - anterior;

            // Redução pode indicar reinicialização,
            // troca de sensor ou inconsistência.
            // Não calculamos consumo automaticamente
            // nesse cenário.

            if (diferenca < 0) {
                throw criarErro(
                    "Foi detectada uma redução no contador de energia. " +
                    "O período precisa ser analisado antes do cálculo.",
                    422
                );
            }

            // Impede somar diferenças de sensores
            // vinculados a pontos distintos no
            // mesmo período.
            if (
                medicoes[i].id_ponto_medicao !==
                medicoes[i - 1].id_ponto_medicao
            ) {
                throw criarErro(
                    "O PZEM possui medições em pontos diferentes no período. " +
                    "Consulte o consumo separadamente por ponto.",
                    422
                );
            }

            consumo += diferenca;
        }

        // ==================================
        // CONSULTAR TARIFA
        // ==================================

        const tarifas =
            await medicaoRepository.buscarTarifaParaPeriodo(
                id,
                inicio,
                fim
            );

        // Mantém a regra de uma única tarifa
        // para todo o período solicitado.

        if (tarifas.length !== 1) {
            throw criarErro(
                "É necessário existir exatamente uma tarifa ativa " +
                "que cubra todo o período consultado.",
                422
            );
        }

        const tarifa = tarifas[0];

        // ==================================
        // VALIDAR COBERTURA DA TARIFA
        // ==================================
        // mysql2 pode retornar DATE como objeto
        // Date. Normalizamos somente para
        // comparar as datas de calendário.

        const formatarDataBanco = (valor) => {
            if (valor instanceof Date) {
                const ano = valor.getFullYear();
                const mes = String(
                    valor.getMonth() + 1
                ).padStart(2, "0");
                const dia = String(
                    valor.getDate()
                ).padStart(2, "0");

                return `${ano}-${mes}-${dia}`;
            }

            return String(valor).slice(0, 10);
        };

        const inicioTarifa = formatarDataBanco(
            tarifa.data_inicial
        );

        const fimTarifa =
            tarifa.data_final === null
                ? null
                : formatarDataBanco(
                    tarifa.data_final
                );

        if (
            inicioTarifa > inicio ||
            (fimTarifa !== null && fimTarifa < fim)
        ) {
            throw criarErro(
                "A tarifa encontrada não cobre todo o período solicitado.",
                422
            );
        }

        // ==================================
        // VALIDAR VALOR DA TARIFA
        // ==================================

        const valorKwh = Number(
            tarifa.valor_kwh
        );

        if (
            !Number.isFinite(valorKwh) ||
            valorKwh < 0
        ) {
            throw criarErro(
                "A tarifa possui valor inválido.",
                422
            );
        }

        // ==================================
        // CALCULAR CUSTO ESTIMADO
        // ==================================

        const custo = consumo * valorKwh;

        return {
            id_pzem: id,
            inicio,
            fim,
            quantidade_medicoes: medicoes.length,
            primeira_medicao: medicoes[0].data_hora,
            ultima_medicao:
                medicoes[medicoes.length - 1].data_hora,
            consumo_kwh: Number(
                consumo.toFixed(6)
            ),
            tarifa: {
                id: tarifa.id,
                descricao: tarifa.descricao,
                valor_kwh: valorKwh
            },
            custo_estimado: Number(
                custo.toFixed(2)
            ),
            moeda: "BRL"
        };
    }

        // ==========================================
    // CALCULAR INDICADORES ENERGÉTICOS
    // ==========================================
    // Centraliza os cálculos utilizados pelos
    // seis cards energéticos do dashboard.

    async calcularIndicadores(inicio, fim, filtros = {}) {

        // Valida o período solicitado.
        if (
            !validarData(inicio) ||
            !validarData(fim) ||
            inicio > fim
        ) {
            throw criarErro(
                "Informe datas válidas no formato YYYY-MM-DD."
            );
        }

        // Valida o identificador do PZEM, quando informado.
        if (filtros.id_pzem != null) {
            filtros.id_pzem = validarId(
                filtros.id_pzem,
                "ID do PZEM"
            );
        }

        // Consulta as medições do período.
        const medicoes =
            await medicaoRepository.buscarMedicoesParaIndicadores(
                inicio,
                fim,
                filtros
            );

        // Agrupa as medições por sensor.
        const grupos = new Map();

        for (const medicao of medicoes) {

            const id = medicao.id_pzem;

            if (!grupos.has(id)) {
                grupos.set(id, []);
            }

            grupos.get(id).push(medicao);
        }

        // Retorno padrão quando não existem dados suficientes.
        const resultado = {
            inicio,
            fim,
            quantidade_medicoes: medicoes.length,
            consumo_total_kwh: null,
            consumo_medio_kw: null,
            pico_consumo_kw: null,
            maior_consumo: null,
            custo_estimado: null,
            variacao_percentual: null,
            moeda: "BRL"
        };

        if (grupos.size === 0) {
            return resultado;
        }

        // Verifica possíveis sobreposições de medição.
        // Nesta versão, não soma sensores do mesmo local,
        // evitando apresentar um total potencialmente duplicado.
        const locais = new Set();

        for (const leituras of grupos.values()) {

            const local = leituras[0].id_local;

            if (
                local == null ||
                locais.has(local) ||
                leituras.some(m =>
                    m.id_local !== local ||
                    m.id_ponto_medicao !==
                        leituras[0].id_ponto_medicao
                )
            ) {
                throw criarErro(
                    "Existem pontos com abrangência ambígua. " +
                    "Selecione um PZEM específico.",
                    422
                );
            }

            locais.add(local);
        }

        // Variáveis utilizadas nos cálculos.
        let consumoTotal = 0;
        let potenciaMedia = 0;
        let custoTotal = 0;
        let custoDisponivel = true;
        let maiorConsumo = null;

        // Agrupa potências registradas no mesmo horário.
        const potenciasPorHorario = new Map();

        // Calcula o consumo individual de cada sensor.
        for (const [id, leituras] of grupos) {

            if (leituras.length < 2) {
                return resultado;
            }

            let consumo = 0;

            for (let i = 1; i < leituras.length; i++) {

                const anterior = Number(
                    leituras[i - 1].energia_acumulada
                );

                const atual = Number(
                    leituras[i].energia_acumulada
                );

                // Impede cálculos com contadores inválidos.
                if (
                    !Number.isFinite(anterior) ||
                    !Number.isFinite(atual) ||
                    anterior < 0 ||
                    atual < anterior
                ) {
                    throw criarErro(
                        "Contador de energia inconsistente.",
                        422
                    );
                }

                consumo += atual - anterior;
            }

            consumoTotal += consumo;

            // Calcula a potência média no intervalo medido.
            const primeira = new Date(
                String(leituras[0].data_hora).replace(" ", "T")
            );

            const ultima = new Date(
                String(
                    leituras[leituras.length - 1].data_hora
                ).replace(" ", "T")
            );

            const horas = (ultima - primeira) / 3600000;

            if (!Number.isFinite(horas) || horas <= 0) {
                return resultado;
            }

            potenciaMedia += consumo / horas;

            // Identifica o ponto com maior consumo.
            if (
                maiorConsumo === null ||
                consumo > maiorConsumo.consumo_kwh
            ) {
                maiorConsumo = {
                    id_pzem: id,
                    id_ponto_medicao:
                        leituras[0].id_ponto_medicao,
                    nome: leituras[0].ponto_medicao,
                    consumo_kwh: consumo
                };
            }

            // Consulta a tarifa aplicável ao sensor.
            const tarifas =
                await medicaoRepository.buscarTarifaParaPeriodo(
                    id,
                    inicio,
                    fim
                );

            if (
                tarifas.length === 1 &&
                tarifas[0].valor_kwh != null &&
                Number.isFinite(Number(tarifas[0].valor_kwh)) &&
                Number(tarifas[0].valor_kwh) >= 0
            ) {
                custoTotal +=
                    consumo * Number(tarifas[0].valor_kwh);
            } else {
                custoDisponivel = false;
            }

            // Organiza as potências simultâneas.
            for (const leitura of leituras) {

                const horario = String(leitura.data_hora);

                if (!potenciasPorHorario.has(horario)) {
                    potenciasPorHorario.set(
                        horario,
                        new Map()
                    );
                }

                potenciasPorHorario.get(horario).set(
                    id,
                    Number(leitura.potencia_ativa) / 1000
                );
            }
        }

        // Identifica o pico de potência simultânea.
        let pico = null;

        for (const potencias of potenciasPorHorario.values()) {

            // Considera somente horários com todos os sensores.
            if (potencias.size !== grupos.size) {
                continue;
            }

            const valores = [...potencias.values()];

            if (valores.some(v => !Number.isFinite(v) || v < 0)) {
                continue;
            }

            const total = valores.reduce(
                (soma, valor) => soma + valor,
                0
            );

            if (pico === null || total > pico) {
                pico = total;
            }
        }

        // ======================================
        // VARIAÇÃO EM RELAÇÃO AO PERÍODO ANTERIOR
        // ======================================

        const dataInicio = new Date(inicio + "T00:00:00Z");
        const dataFim = new Date(fim + "T00:00:00Z");

        const dias =
            Math.round((dataFim - dataInicio) / 86400000) + 1;

        const inicioAnterior = new Date(
            dataInicio.getTime() - dias * 86400000
        ).toISOString().slice(0, 10);

        const fimAnterior = new Date(
            dataInicio.getTime() - 86400000
        ).toISOString().slice(0, 10);

        const anteriores =
            await medicaoRepository.buscarMedicoesParaIndicadores(
                inicioAnterior,
                fimAnterior,
                filtros
            );

        let consumoAtualComparavel = 0;
        let consumoAnterior = 0;
        let comparacaoValida = true;

        // Compara os mesmos sensores e horários equivalentes.
        for (const [id, leituras] of grupos) {

            const deslocamento = dias * 86400000;

            const converterData = valor =>
                new Date(
                    String(valor).replace(" ", "T")
                ).getTime();

            const limiteInicial =
                converterData(leituras[0].data_hora) -
                deslocamento;

            const limiteFinal =
                converterData(
                    leituras[leituras.length - 1].data_hora
                ) - deslocamento;

            const historico = anteriores.filter(m =>
                m.id_pzem === id &&
                m.id_ponto_medicao ===
                    leituras[0].id_ponto_medicao &&
                converterData(m.data_hora) >= limiteInicial &&
                converterData(m.data_hora) <= limiteFinal
            );

            // Exige cobertura equivalente para a comparação.
            if (
                historico.length < 2 ||
                converterData(historico[0].data_hora) !==
                    limiteInicial ||
                converterData(
                    historico[historico.length - 1].data_hora
                ) !== limiteFinal
            ) {
                comparacaoValida = false;
                break;
            }

            for (let i = 1; i < historico.length; i++) {

                const anterior =
                    Number(historico[i - 1].energia_acumulada);

                const atual =
                    Number(historico[i].energia_acumulada);

                if (
                    !Number.isFinite(anterior) ||
                    !Number.isFinite(atual) ||
                    anterior < 0 ||
                    atual < anterior
                ) {
                    comparacaoValida = false;
                    break;
                }

                consumoAnterior += atual - anterior;
            }

            consumoAtualComparavel +=
                Number(
                    leituras[leituras.length - 1].energia_acumulada
                ) -
                Number(leituras[0].energia_acumulada);
        }

        // Calcula a variação percentual.
        if (comparacaoValida && consumoAnterior > 0) {

            resultado.variacao_percentual = Number(
                (
                    (consumoAtualComparavel - consumoAnterior) /
                    consumoAnterior * 100
                ).toFixed(2)
            );
        }

        // ======================================
        // RETORNO DOS INDICADORES
        // ======================================

        resultado.consumo_total_kwh =
            Number(consumoTotal.toFixed(3));

        resultado.consumo_medio_kw =
            Number(potenciaMedia.toFixed(3));

        resultado.pico_consumo_kw =
            pico === null ? null : Number(pico.toFixed(3));

        resultado.maior_consumo = maiorConsumo
            ? {
                ...maiorConsumo,
                consumo_kwh: Number(
                    maiorConsumo.consumo_kwh.toFixed(3)
                )
            }
            : null;

        resultado.custo_estimado = custoDisponivel
            ? Number(custoTotal.toFixed(2))
            : null;

        return resultado;
    }
}

// ==========================================
// EXPORTAÇÃO DO SERVICE
// ==========================================

export default new MedicaoService();

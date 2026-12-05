// Textos da interface em português (o idioma principal).
//
// Para traduzir: copie este arquivo para <código>.js (ex.: es.js), traduza os
// valores, registre o idioma em i18n/index.js e, se quiser traduzir a lista,
// crie data/kinks.<código>.json (veja data/kinks.en.json). Chaves que faltarem
// num idioma caem para o português. `npm test` confere se os dois arquivos têm
// as mesmas chaves.
//
// Valores podem ser texto, listas de texto ou funções que recebem parâmetros.
// Textos usados com data-i18n-html ou que viram listas podem ter <strong>,
// <em> e <a>: só coloque aqui HTML escrito por você.

const plural = (n, one, many) => (n === 1 ? one : many);

export default {
  meta: {
    description: "Compare preferências íntimas em sigilo, sem cadastro.",
  },

  common: {
    language: "Idioma",
    copy: "Copiar",
    copied: "Copiado",
    copyFailed: "Não deu para copiar",
    copyLink: "Copiar link",
    shareLink: "Compartilhar link",
    review: "Revisar respostas",
    home: "Início",
    back: "Voltar",
    you: "Você",
    partner: "Parceiro(a)",
  },

  scale: [
    "",
    "Nunca faria",
    "Não me atrai, mas poderia tentar",
    "Curiosidade, talvez eu goste",
    "Gosto",
    "Gosto muito",
    "Preciso disso",
  ],
  roles: { give: "Fazer", receive: "Receber" },

  gate: {
    title: "Conteúdo para maiores de 18 anos",
    text: "Este site trata de preferências sexuais entre adultos. Para continuar, confirme que você tem 18 anos ou mais.",
    yes: "Tenho 18 anos ou mais",
    no: "Não tenho",
    denied: "Este site não é para você. Pode fechar esta página.",
  },

  home: {
    title: "Descubram o que vocês dois curtem",
    lead: "Cada pessoa avalia uma lista de práticas em segredo. No final, aparecem <strong>só os itens que os dois marcaram</strong>. O resto nunca é mostrado.",
    liveTitle: "Ao vivo, juntos",
    liveText: "Os dois respondem ao mesmo tempo, cada um no seu aparelho, acompanham o progresso do outro e veem o resultado juntos.",
    liveStart: "Fazer ao vivo",
    soloTitle: "No seu ritmo, com código",
    soloText: "Responda quando quiser, gere um código e compare com o de outra pessoa depois.",
    start: "Começar",
    continue: "Continuar",
    progress: (answered, total) => `Você já respondeu ${answered} de ${total}.`,
    duration: "Leva uns 10 minutos.",
    compareTitle: "Comparar códigos",
    compareText: "Já tem o seu código e o da outra pessoa?",
    compareStart: "Comparar",
    privacyTitle: "Como fica minha privacidade?",
    privacyPoints: [
      "Sem cadastro, nome, e-mail ou login.",
      "Respostas abaixo do mínimo que você escolher, e itens pulados, nem saem do seu aparelho.",
      "O que é enviado fica guardado criptografado, com uma chave que depende do código. O código em si não é guardado.",
      "O resultado mostra só os itens em comum, nunca as notas.",
      "Sessões ao vivo somem em até 24 horas, e qualquer um dos dois pode apagá-las antes. Códigos expiram em até 30 dias, e você pode apagar o seu antes com a chave de exclusão.",
      "<strong>Atenção:</strong> quem compara com você pode marcar tudo no máximo para descobrir o que você marcou. Faça isso só com quem você confia.",
      "Sem anúncios, rastreadores ou análises de acesso.",
    ],
    privacyLink: "Política de privacidade completa",
    clearLocal: "Apagar respostas salvas neste aparelho",
    clearConfirm: "Apagar as respostas salvas neste aparelho?",
  },

  privacy: {
    warningTitle: "Antes de compartilhar seu código",
    warningText: "Quem tiver o seu código pode descobrir o que você respondeu. Se a pessoa marcar tudo no máximo e comparar com o seu código, o resultado mostra todos os itens que você compartilhou. Comparando em níveis diferentes, dá até para deduzir suas notas. Mande o código só para quem você confia e deixe poucos usos (1 basta para uma comparação).",
  },

  live: {
    title: "Sessão ao vivo",
    intro: "Os dois respondem ao mesmo tempo, cada um no seu aparelho. Vocês veem o progresso um do outro e, quando os dois terminarem, o resultado aparece para os dois.",
    steps: [
      "Uma pessoa cria a sessão e manda o código ou o link para a outra.",
      "Cada um responde no seu aparelho, em segredo.",
      "Quando os dois terminarem, aparecem só os itens que combinaram.",
    ],
    create: "Criar sessão",
    joinLabel: "Ou entre com o código que recebeu",
    join: "Entrar",
    codeHint: "Mande este código ou o link para a outra pessoa. Só duas pessoas podem entrar.",
    you: "Você",
    partner: "Parceiro(a)",
    waitingPartner: "Ainda não entrou. Mande o código.",
    online: "online",
    offline: "fora do ar",
    progress: (answered, total) => `${answered} de ${total} respondidas`,
    done: "Terminou ✓",
    notStarted: "Ainda não começou",
    answer: "Responder",
    continue: "Continuar respondendo",
    waiting: "Esperando a outra pessoa terminar…",
    seeResults: "Ver resultado",
    unfinish: "Voltar e editar minhas respostas",
    sameAnswers: "As respostas são as mesmas do teste no seu ritmo: se você já respondeu neste aparelho, elas são aproveitadas.",
    end: "Encerrar a sessão e apagar as respostas dos dois",
    endConfirm: "Encerrar a sessão? As respostas enviadas pelos dois são apagadas e o resultado some para os dois.",
    connecting: "Conectando…",
    reconnecting: "Conexão perdida. Tentando de novo…",
    ended: "A sessão foi encerrada e as respostas foram apagadas.",
    switchConfirm: "Você já está em outra sessão ao vivo neste aparelho. Sair dela e entrar nesta?",
    banner: (text) => `Ao vivo · Parceiro(a): ${text}`,
    bannerWaiting: "Ao vivo · Esperando a outra pessoa entrar",
    shareText: (code) => `Vamos fazer o KinkList juntos? Código da sessão: ${code}`,
  },

  test: {
    step: (n, total) => `Parte ${n} de ${total}`,
    progressLabel: "Respostas",
    progress: (answered, total, skipped) =>
      `${answered} de ${total} respondidas${skipped ? ` · ${skipped} ${plural(skipped, "pulada", "puladas")}` : ""}`,
    overview: "Progresso por parte",
    overviewSummary: (complete, total) => `· ${complete} de ${total} completas`,
    complete: "Completa",
    legend: "Escala e como responder",
    legendRoles: "Alguns itens têm dois lados, como <em>Dominar</em> e <em>Ser dominado(a)</em>. Avalie cada lado.",
    legendSkip: "Toque de novo numa nota para apagá-la. Use <strong>Pular</strong> para não responder: o item não será compartilhado.",
    legendTips: "Alguns itens têm uma imagem de exemplo em <strong>Ver imagem</strong>. Ela vem do Wikimedia Commons e só é carregada quando você toca no botão.",
    showImage: "Ver imagem",
    hideImage: "Ocultar imagem",
    imageAlt: (label) => `Imagem de exemplo: ${label}`,
    imageCredit: "Imagem do Wikimedia Commons (autoria e licença)",
    rejectCategory: "Nada disso me atrai: marcar tudo desta parte como 1",
    rejectConfirm: (category) => `Marcar todos os itens de "${category}" como 1 (Nunca faria)? As respostas que você já deu nesta parte serão substituídas.`,
    skipBlanks: "Pular tudo o que está em branco nesta parte",
    next: "Próxima",
    finish: "Concluir",
    back: "Voltar",
    start: "Início",
    skip: "Pular",
    skipped: "Pulado",
    skipLabel: (name) => `Pular: ${name}`,
    noAnswer: "Sem resposta",
    notShared: "Não será compartilhado",
  },

  blank: {
    title: (n) => (n === 1 ? "Ficou 1 resposta em branco" : `Ficaram ${n} respostas em branco`),
    text: "Respostas em branco não serão compartilhadas. Foi de propósito, ou ficou algo para trás?",
    count: (n) => ` · ${n} em branco`,
    review: "Revisar o que ficou em branco",
    skip: "Foi de propósito: pular e continuar",
  },

  share: {
    previewTitle: (n) => (n === 1 ? "Ver o item que pode aparecer" : `Ver os ${n} itens que podem aparecer`),
    previewHint: "Isto é o que será enviado. A outra pessoa só vê os itens que ela também compartilhou e que chegam ao nível da comparação, nunca as notas.",
    previewEmpty: "Nada atinge esse mínimo.",
    legend: "O que pode ser compartilhado",
    choice: (n) => (n === 1 ? "Compartilhar tudo o que avaliei, inclusive 1" : `Só compartilhar o que avaliei ${n}${n < 6 ? " ou mais" : ""}`),
    count: (shared, rated) =>
      `Com esse mínimo, ${shared} de ${rated} respostas avaliadas podem aparecer numa comparação. As outras, e as puladas, nem saem do seu aparelho.`,
  },

  submit: {
    title: "Gerar seu código",
    summarySkipped: (rated, total, skipped) =>
      `Você avaliou ${rated} de ${total} e pulou ${skipped}. O que foi pulado não será compartilhado.`,
    summaryAll: (total) => `Você avaliou todos os ${total}.`,
    validity: "Validade e usos",
    expiry: "Expira em (dias)",
    expiryHint: "De 1 a 30 dias. Depois disso o código e suas respostas são apagados.",
    uses: "Número de comparações",
    usesHint: "Cada comparação usa 1 uso. Quando acabar, o código é apagado. Quanto menos usos, menos dá para descobrir sobre você.",
    unlimited: "Sem limite de usos (ainda expira na data escolhida)",
    keepLocal: "Manter minhas respostas salvas neste aparelho para editar depois",
    button: "Gerar código",
    badExpiry: "A validade deve ser de 1 a 30 dias.",
    badUses: "O número de comparações deve ser de 1 a 1000.",
  },

  finish: {
    title: "Enviar suas respostas",
    hint: "Depois de enviar, você ainda pode voltar e editar até a outra pessoa terminar.",
    button: "Enviar respostas",
    notConnected: "Sem conexão com a sessão. Espere reconectar e tente de novo.",
  },

  code: {
    title: "Seu código",
    meta: (until, uses) => `Válido até ${until} · ${uses}.`,
    uses: (n) => (n === null ? "comparações ilimitadas" : n === 1 ? "1 comparação" : `${n} comparações`),
    sendTitle: "Enviar para a outra pessoa",
    sendText: "O link já abre a comparação com o seu código preenchido. Ele não passa pelo nosso servidor.",
    keyTitle: "Chave de exclusão",
    keyText: "Com o código e esta chave você pode apagar suas respostas antes do prazo, em <a href=\"#/apagar\">Apagar um código</a>. <strong>Ela aparece só agora.</strong> Guarde e não envie para ninguém.",
    compareNow: "Comparar agora",
    shareText: (code) => `Meu código do KinkList: ${code}`,
  },

  compare: {
    title: "Comparar códigos",
    linkHint: "O código da outra pessoa veio do link. Ainda não tem o seu? <a href=\"#/teste\">Faça o teste</a> primeiro: o código dela fica guardado nesta aba.",
    mine: "Seu código",
    partner: "Código da outra pessoa",
    level: "Mostrar itens que os dois avaliaram pelo menos",
    levelOption: (n, label) => `${n}: ${label}${n < 6 ? " ou mais" : ""}`,
    levelHint: "O mínimo de compartilhamento de cada pessoa sempre vale, mesmo se o nível escolhido for menor.",
    usesHint: "Cada comparação usa 1 uso de cada código.",
    button: "Comparar",
    badFormat: "Cada código tem 8 caracteres: letras e números, sem 0, O, 1, I ou L.",
  },

  results: {
    title: (n) => (n === 0 ? "Nenhuma combinação" : n === 1 ? "1 combinação" : `${n} combinações`),
    meta: (n, label) => `Itens que os dois avaliaram ${n} (${label}) ou mais, respeitando o mínimo de compartilhamento de cada um.`,
    level: "Nível",
    empty: "Nada combinou nesse nível. Tentem um nível mais baixo.",
    allHighTitle: "Atenção: a outra pessoa deu nota alta a quase tudo",
    allHighText: "Ela marcou 5 ou 6 em quase todos os itens da lista. Pode ser sincero, mas também é o jeito de descobrir tudo o que você marcou: quem marca tudo no máximo vê todos os itens que você compartilhou. Se isso não parece com essa pessoa, desconfie.",
    maybeTitle: "Talvez",
    maybeText: "Um de vocês marcou no nível escolhido ou acima; o outro marcou mais baixo, mas ainda quis compartilhar. Bom assunto para conversar.",
    direction: (you, partner) => `Você: ${you} · Parceiro(a): ${partner}`,
    notSaved: "Os resultados não ficam salvos. Ao sair desta página, eles somem.",
    copy: "Copiar lista",
    again: "Comparar com outro nível",
    backToLive: "Voltar à sessão",
    makeCode: "Gerar um código com minhas respostas",
    textHeader: (n, level) => `KinkList: ${n} ${plural(n, "combinação", "combinações")} (nível ${level} ou mais)`,
    textMaybe: "Talvez",
  },

  delete: {
    title: "Apagar um código",
    text: "Use o código e a chave de exclusão que apareceram quando o código foi criado. As respostas são apagadas na hora e o código para de funcionar.",
    code: "Código",
    key: "Chave de exclusão",
    done: "Pronto. O código e as respostas dele foram apagados.",
    button: "Apagar definitivamente",
    badFormat: "Confira os dados: o código tem 8 caracteres e a chave de exclusão tem 10.",
    confirm: "Apagar este código e as respostas dele? Isso não pode ser desfeito.",
  },

  footer: {
    delete: "Apagar um código",
    privacy: "Privacidade",
  },

  safety: {
    title: "Antes de começar",
    points: [
      "<strong>Consentimento sempre.</strong> Um item em comum é um ponto de partida para conversar, não um \"sim\" automático. Qualquer pessoa pode dizer não ou mudar de ideia a qualquer momento, inclusive no meio.",
      "<strong>Palavra de segurança.</strong> Combinem uma palavra para parar na hora e um gesto para quando não der para falar. Quando ela aparecer, tudo para, sem discussão.",
      "<strong>Limites antes da cena.</strong> Conversem antes sobre o que pode e o que não pode, e comecem devagar com qualquer coisa nova.",
      "<strong>Segurança física.</strong> Informem-se antes de práticas de risco, como amarras, impacto ou qualquer pressão no pescoço. Evitem álcool e drogas ao experimentar algo novo.",
      "<strong>Sem pressão.</strong> Responda com sinceridade e só se quiser. Ninguém pode exigir seu código ou suas respostas.",
      "<strong>Cuidado depois.</strong> Reservem um tempo para carinho e para conversar sobre como foi.",
    ],
    ok: "Entendi, vamos lá",
  },

  // Erros que o servidor devolve como código (veja ERRORS em src/worker.js e
  // LIVE_ERRORS em src/live.js).
  errors: {
    generic: "Algo deu errado. Tente de novo.",
    offline: "Sem conexão. Verifique a internet e tente de novo.",
    list: "Não foi possível carregar a lista. Verifique a conexão e recarregue a página.",
    not_found: "Não encontrado.",
    method_not_allowed: "Método não permitido.",
    bad_origin: "Origem não permitida.",
    bad_format: "Formato inválido.",
    too_large: "Envio grande demais.",
    rate_limited: "Muitas tentativas. Espere um minuto e tente de novo.",
    invalid_settings: "Configurações inválidas.",
    nothing_shared: "Nenhuma resposta atinge o mínimo escolhido. Responda mais itens ou escolha um mínimo menor.",
    invalid_level: "Nível inválido.",
    invalid_code: "Código inválido, expirado ou sem usos restantes.",
    same_code: "Os dois códigos são iguais. Use o seu código e o da outra pessoa.",
    invalid_delete: "Código ou chave de exclusão inválidos, ou o código já expirou.",
    upgrade_required: "Seu navegador não conseguiu abrir a conexão ao vivo.",
    server_error: "Algo deu errado. Tente de novo.",
    invalid_session: "Sessão não encontrada ou já encerrada. Confira o código.",
    session_full: "Esta sessão já tem duas pessoas.",
    replaced: "Esta sessão foi aberta em outra aba ou aparelho. Use a outra aba, ou recarregue esta página para continuar aqui.",
    locked: "Os dois já terminaram, então as respostas não podem mais mudar.",
    not_ready: "O resultado aparece quando os dois terminarem.",
  },
};

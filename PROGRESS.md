# PROGRESS.md — andamento do Painel LCDPR

_Última atualização: 07/12/2026 (fase 16)_

## Feito
### Fase 0 — Fundação (PR #1, já na `main`)
- Vite + TypeScript + Vitest, CI, deploy no GitHub Pages (publicado e funcionando).
- Sigilo: `.gitignore`, `npm run sigilo` no CI, CSP sem conexão de rede.

### Fase 1 — Parser e validação (branch `fase-1-parser`)
- Leiaute 1.3 conferido no Manual oficial e transcrito em `src/parser/leiaute.ts`.
- Leitor orientado à tabela (`parser.ts`) e validações (`validacoes.ts`):
  estrutura, campos, integridade, conciliação Q100 x Q200 e saldos, riscos.
- Leitura em Web Worker (60 mil linhas em ~0,6 s no teste).
- Gerador de arquivos sintéticos e duas fixtures (íntegra e com problemas).
- Aba Saúde do Arquivo: conclusão no título, contadores, resumo por regra,
  tabela com filtros, busca, paginação e exportação CSV.
- Privacidade: aviso fixo, salvamento opcional (desligado por padrão) e botão
  "Apagar dados deste computador".
- 52 testes passando.

### Fase 2 — Cálculos (branch `fase-2-dominio`)
- Agregações: totais, por mês (12 meses, acumulado), por imóvel, conta, tipo de documento e participante.
- Consolidação de produtores com diagnóstico parcela x operação inteira e 3 critérios.
- IRPF: resultado real x 20% da receita bruta, prejuízo compensável, estimativa a 27,5%, insights com base legal.
- Projeção até dezembro (sazonal ou média) e simulação antecipar/postergar.
- 69 testes passando.

### LCDPR de exemplo (PR #4, já na `main`)
- `tests/fixtures/exemplo-lcdpr-2024.txt` e `-2025.txt`: produtor fictício, 3 imóveis (um em condomínio 60/40),
  calendário agrícola de MS, resultado positivo (margem ~13% e ~30%), Validador sem erros nem alertas.

### Fase 3 — Painel do Livro Caixa (branch `fase-3-painel`)
- Dois módulos no cabeçalho: Validador (antes de transmitir) | Painel do Livro Caixa (arquivos transmitidos).
- Barra do Painel: produtor (todos ou um), ano-base, critério de consolidação (com avisos) e saúde dos arquivos.
- Abas: Visão Executiva (KPIs com variação vs. ano anterior, IRPF estimado, 3 destaques), Fluxo de Caixa
  (cascata, acumulado, sazonalidade), Receitas & Despesas (top 10, tipo de documento, contas, tabela mensal),
  Imóveis (resultado por imóvel e cartões), Comparativo (produtores e ano contra ano), Detalhamento
  (todos os Q100 com filtros, busca sem acento, ordenação, rolagem virtual e CSV).
- ECharts 6.1 (modular, SVG) com a paleta Grupo Paraná; todo título diz a conclusão (`domain/destaques.ts`).
- 87 testes passando.

### Fase 5 (antecipada) — Relatórios para impressão (branch `fase-5-impressao`)
- Botão "Imprimir / salvar PDF" no Validador e "Imprimir relatório executivo" no Painel.
- Impressão pelo próprio navegador (A4 retrato, `src/report/impressao.ts` + `styles/impressao.css`):
  nada sai do computador, PDF com texto selecionável e gráficos vetoriais.
- Validador: cabeçalho (produtor, CPF, ano-base, arquivo, emissão), conclusão, contagens,
  identificação, resumo por regra e TODAS as ocorrências com linha, campo e como corrigir.
- Executivo: indicadores com variação, aviso de estimativa do IRPF, avisos de consolidação,
  destaques, gráfico mensal, tabela mês a mês, imóveis (gráfico e tabela), 5 maiores clientes e fornecedores.
- 90 testes passando.

### Relatórios detalhados (branch `fase-5-razoes`)
- Menu "Imprimir relatórios" no Painel: Relatório executivo, Livro Caixa completo (por data, saldo linha a
  linha, totais mensais), Razão por imóvel (subtotais), Razão por conta bancária (saldo calculado por conta,
  para conciliar com o extrato) e Razão por participante (total e %). Em A4 paisagem (`report/razoes.ts`).
- Detalhamento: botão "Imprimir (filtro atual)" com os filtros descritos no cabeçalho.

### LCDPR de exemplo: segundo produtor e prévia de 2026 (mesma branch)
- Produtor 2 (CONDOMINO EXEMPLO FICTICIO): pecuária de corte + 40% da Santa Cruz espelhando os lançamentos
  do produtor 1 (mesma data, documento e participante, valor 40/60). 2024 com prejuízo, 2025 com lucro.
  O painel diagnostica "parcela" (somar é o correto).
- Prévia de 2026 do produtor 1 até 31/10/2026 (`ateMes` no gerador).
- Validador: arquivo que termina antes de 31/12 sem situação especial gera o alerta `PREVIA` (não transmitir).
- Painel: ano marcado "(prévia)", aviso na Visão Executiva e no relatório executivo, variações contra o
  MESMO PERÍODO do ano anterior, meses param no último mês do arquivo. Em "todos os produtores", o ano
  anterior só considera os produtores que têm arquivo no ano atual.
- Parâmetros em `scripts/exemplos.ts`; `npm run fixtures` regera tudo. 110 testes passando.

### Fase 4 — Planejamento IRPF (branch `fase-4-irpf`)
- Aba "Planejamento IRPF" no Painel, um cartão por produtor (CPF): real x 20% lado a lado com selo da
  melhor opção e alerta de perda do prejuízo; projeção até dezembro na prévia (com opção de usar só o
  realizado); prejuízo encadeado pelos anos carregados (+ saldo anterior digitado); simulador "e se"
  com ponto de equilíbrio; checklist de cuidados com base legal; relatório para impressão.
- Imposto pela tabela progressiva ANUAL de 2024, 2025 e 2026 (páginas "Tributação de 20XX" da Receita)
  + redução anual da Lei 15.270/2025 a partir de 2026. Vale também para a Visão Executiva, que agora
  soma o imposto de cada produtor (cada CPF tributa a sua parte).
- Limite do LCDPR conferido: R$ 4,8 mi (IN SRF 83/2001, art. 23-A, redação da IN RFB 1.903/2019).
- Cálculos em `domain/planejamento.ts` e `domain/irpf.ts`; tela em `ui/painel/planejamento.ts`;
  relatório em `report/planejamento.ts`. 120 testes.

### Cenários do simulador (branch `fase-4-cenarios`)
- Salvar cenários com nome (por produtor e ano), renomear, apagar e "usar no simulador".
- Comparação lado a lado: melhor opção, base, imposto, economia (definitiva x só adiada para o ano
  seguinte), saldo do Livro Caixa em 31/12 e entrada em janeiro; destaque do cenário com maior
  economia DEFINITIVA; alerta de caixa negativo. Também no relatório de planejamento impresso.
- Guardados no IndexedDB (loja `cenarios`, banco versão 2) SÓ com "Manter as análises" ligado;
  "Apagar dados" apaga junto. Cálculos em `domain/cenarios.ts`. 126 testes.

### Painel interativo (branch `fase-6-painel-interativo`)
- Período: ano civil, safra (mês de início escolhido, padrão julho) ou meses livres; IRPF sempre no ano civil.
- Filtro cruzado por clique (mês, imóvel, cliente/fornecedor, natureza) com faixa "Filtrando" e "Limpar filtros".
- Indicadores de gestão na Visão Executiva: capital de giro, concentração de compradores (HHI) e despesas
  por natureza (inferida, com tela para ajustar; ajustes no IndexedDB v3 só com "Manter").
- Alertas acionáveis no topo (capital de giro, comprador dominante, imóvel negativo, natureza que mais
  cresceu, queda de margem, comprovação fraca, limite do LCDPR, janela de planejamento).
- Relatórios coloridos; nomes de cada produtor no cabeçalho; impressão unificada ou separada por produtor;
  Livro Caixa de um mês com saldo inicial e final (também no Detalhamento).
- Corrigido: cascata do Fluxo de Caixa não desenhava os meses com caixa acumulado negativo. 146 testes.

### DIRPF e novos avisos do Validador (branch `fase-7-dirpf-avisos`)
- Ficha Atividade Rural da DIRPF por CPF (`domain/dirpf.ts`, `report/dirpf.ts`): imóveis do 0040 com a condição
  de exploração da DIRPF (sugestão), receitas e despesas mês a mês, resultado, prejuízo anterior/compensado/a
  compensar nas duas opções (real e 20%), receitas para conferir e avisos. Na aba Planejamento (recolhida, por
  produtor) e no menu "Imprimir relatórios" (um produtor por página). Só o realizado; prévia avisada.
- Validador: receita com histórico de arrendamento/aluguel, venda de terra nua ou de bem do imobilizado (alerta
  com base legal); duplicidade por participante (mesma data, valor e participante, documento diferente);
  valor redondo alto (info, a partir de R$ 10.000,00 múltiplo de R$ 1.000,00); despesa sem documento cita a
  comprovação (IN SRF 83/2001, arts. 10 e 22). CPF/CNPJ inválido de participante já era erro. 175 testes.

### Relatórios coloridos: reforço (branch `fase-8-relatorio-colorido`)
- Cor exata em todos os elementos do relatório; dica "Saiu sem cor?" no menu de impressão; versão do site
  (data do build + commit) no rodapé da página e de todos os relatórios.

### Tooltips em reais pt-BR (branch `fase-9-tooltips-ptbr`)
- Corrigido: gráficos com tooltip próprio (Comparativo, Imóveis, Receitas & Despesas, Gestão) mostravam centavos
  no padrão americano. Agora todos usam "R$ 1.234,56". 178 testes.

### Relatório completo (branch `fase-10-relatorio-completo`)
- Nova opção "Relatório completo" em Imprimir relatórios: Visão Executiva, Fluxo de Caixa, Receitas & Despesas,
  Imóveis, Comparativo e Planejamento IRPF num só PDF colorido, cada aba em página nova; modo separado repete as
  abas por produtor. 180 testes.

### Relatório completo: gráficos e quebras (branch `fase-11-relatorio-completo-ajustes`)
- Gráficos saíam vazios no PDF (animação x impressão imediata): corrigido para todos os relatórios.
- Menos páginas em branco: as abas de um produtor seguem em sequência; título nunca sozinho no pé da página;
  mês da tabela mensal volta a aparecer. 180 testes.

### Importar do Google Drive (branch `fase-12-google-drive`)
- Botão "Importar do Google Drive" ao lado da área de arrastar, só quando as chaves do Google estão configuradas.
- Login do Google no navegador (escopo `drive.file`), seletor de arquivos do Google (TXT, todos os arquivos e
  Drives compartilhados, vários de uma vez) e download direto para o navegador; mesmo fluxo de análise.
- CSP: sem chaves, idêntica à anterior; com chaves, libera só endereços do Google (`src/config/csp.ts`).
- Passo a passo para criar o projeto no Google Cloud e guardar as chaves no GitHub: `docs/google-drive.md`.
- Pendente com Ananda: criar o projeto no Google Cloud, cadastrar as 3 Variables e testar com um TXT real
  (o fluxo com o Google de verdade não pôde ser testado aqui, sem as chaves).
- 188 testes.

### Revisão geral e correções (branch `fase-13-revisao-bugs`)
- Teste automático no navegador: todas as abas x ano civil, safra e período livre x produtores x critérios de
  consolidação x todos os relatórios (sem nenhum erro de tela); 327 tooltips conferidos (todos em R$ pt-BR).
- Corrigido: PDF do Relatório completo com gráficos invadindo o cartão vizinho (tabela mensal larga fazia o Chrome
  reduzir a página); KPI de IRPF passando da margem no relatório executivo.
- Corrigido: alerta "receita perto do limite do LCDPR" somava todos os produtores (a obrigação é por CPF).
- Corrigido: prejuízo encadeado ignorava a opção pelos 20% informada no 0010 dos anos anteriores.
- Corrigido: empate entre real e 20% mostrava texto errado; com prejuízo acumulado o real é o indicado.
- Corrigido: título de sazonalidade dizia "3 meses" quando a receita entrou em 1 ou 2 meses.
- Corrigido: produtor em prévia + outro completo no mesmo ano cortava os meses (gráfico não batia com o total).
- Corrigido: filtro de mês ficava preso ao mudar o período livre; mensagem de arquivos lidos/falhos e aviso de
  arquivo que não é LCDPR.
- Validador: novas regras (linhas em branco no fim, hierarquia 0045, situação especial, versão do leiaute,
  20% com prejuízo, condomínio acima de 100%, CNPJ alfanumérico). 197 testes.

### Checkup antes dos relatórios (branch `fase-14-checkup-relatorios`, 07/12/2026)
- Main conferida: build, typecheck, sigilo e testes verdes; deploy do GitHub Pages da última versão com sucesso.
- Painel rodado com os 5 TXT de exemplo (Playwright): todas as abas x 2024/2025/2026 x produtores; nenhum erro de tela.
- Totais conferidos por um script independente lendo os TXT: receita, despesa, resultado, saldo de cada Q100, Q200 e
  QTD_LIN; relatório executivo, ficha DIRPF (20% e real, prejuízo compensado), Livro Caixa de abril e safra 2025/26 batem.
- Corrigido: Livro Caixa e razões repetiam a linha de TOTAL no pé de cada página (o Chrome repete o `<tfoot>`); agora sai
  uma vez, no fim.
- Corrigido: safra de produtor sem arquivo do ano seguinte mostrava dois avisos contraditórios ("cortado em dezembro" e
  "não tem arquivo de 2026"); agora só o do corte. 206 testes.
- Conhecido (cosmético): Livro Caixa de mês curto pode deixar só o rodapé na página 2.

### Projeções com o Protheus (branch `fase-15-projecao-protheus`, 07/12/2026)
- Novo módulo "Projeções" (à parte, simulação): importa as planilhas .xlsx de contas a pagar e a receber do Protheus,
  liga prefixo de filial → produtor (com % de condomínio) e mostra caixa mês a mês (LCDPR realizado + títulos em
  aberto), IRPF projetado por CPF (real x 20%, ponto de equilíbrio, despesas de jan–fev antecipáveis), atrasados com
  possível baixa pendente, receitas que podem não ser rurais e o de-para das naturezas. Relatório impresso e CSV.
- Leitor de .xlsx próprio (sem biblioteca), conferido com as planilhas reais da Ananda só na máquina de trabalho
  (nada versionado): 1.176 + 17.491 títulos lidos em 0,6 s, somas batem com a linha "Total".
- Exemplos sintéticos: `tests/fixtures/exemplo-protheus-pagar.xlsx` e `exemplo-protheus-receber.xlsx`.
- Corrigido de passagem: ícone gigante no quadro de avisos amarelo (também aparecia no Painel).

### Fase 16 — Antecipar despesas e painel mais limpo (branch `fase-16-antecipar-despesas`, 07/12/2026)
- Cards A receber / A pagar / Em atraso das Projeções viram botões: abrem a lista de títulos. No A pagar, marcar despesas
  que vencem depois de dezembro (ou "Marcar despesas de jan–fev") simula o IRPF por CPF sem e com a antecipação.
- Projeção começa no mês da data de referência; mês com LCDPR e títulos = "misto". Card "Realizado" mostra o último
  lançamento (antes dizia "até dez/2026" numa prévia até novembro).
- Textos explicativos recolhidos em "Saiba mais" em todo o painel; "Antes de decidir: cuidados e base legal" fechado.
- Memória de cálculo do imposto visível (base × alíquota − parcela a deduzir = imposto) no Planejamento, nas Projeções
  e no relatório do planejamento.
- 222 testes.

### Fase 17 — Filial 0709 fora das Projeções (branch `fase-17-filial-0709`, 07/12/2026)
- 0709 entra na lista padrão de filiais fora do livro caixa; quem já tinha a configuração salva recebe a 0709 sem perder
  as escolhas anteriores. Fase 16 já está na `main` (PR #22).

### Fase 18 — Relatório de Planejamento do IRPF nas Projeções (branch `fase-18-relatorio-planejamento-irpf`, 07/12/2026)
- Botão "Imprimir planejamento IRPF" (resumo, plano de ação, por CPF, anexo dos selecionados, cuidados) e
  "Imprimir selecionados" na simulação do card A pagar. 224 testes. Fase 17 já na `main` (PR #23).

### Fase 19 — Resultado real x 20% lado a lado (branch `fase-19-real-x-20-lado-a-lado`, 07/12/2026)
- Quadro com os dois cenários de todos os produtores no início dos relatórios de Planejamento (Painel e Projeções). 225 testes.
  Fase 18 já na `main` (PR #24).

### Fase 20 — Retrato/paisagem, letra maior e relatório mais curto (branch `fase-20-orientacao-relatorios`, 07/12/2026)
- Escolha do papel no menu de impressão, na aba Planejamento e nas Projeções; letra maior; geral + um CPF por página no
  Planejamento; caixa mês a mês fora do impresso das Projeções (na tela, bloco fechado). 225 testes. Fase 19 na `main` (PR #25).

### Fase 21 — Exportação direta do Protheus + cadastro de naturezas (branch `fase-21-protheus-direto`, 07/12/2026)
- Leitura da "Listagem do Browse" (pagar e receber, natureza por código, Vencto Real), cadastro de naturezas opcional, de-para
  sugerido (resultado/fora, duvidosas marcadas) também no contas a receber. 250 testes. Fase 20 na `main` (PR #26).

### Fase 22 — Relatório de Planejamento limpo (branch `fase-22-relatorio-limpo`, 07/12/2026)
- Sem textos explicativos: indicadores em tabela; cuidados e base legal opcionais e em página própria. 252 testes (com a fase 21). Fase 21 na `main` (PR #27).

### Fase 23 — Ajustes do Livro Caixa após análise (branch `fase-23-ajustes-livro-caixa`, 18/12/2026)
- Bloco "Ajustes do Livro Caixa após análise" na aba Planejamento IRPF e nas Projeções: aumentar/diminuir receita ou despesa
  com motivo; entra no IRPF estimado, no simulador e no prejuízo encadeado; relatórios de Planejamento listam os ajustes.
  Não muda o arquivo, o caixa, as abas gráficas nem a ficha DIRPF. 261 testes.

## Em andamento
- Fase 23 (ajustes do Livro Caixa) em Pull Request, aguardando a Ananda.

## Pendências / dúvidas para a Ananda
- CNPJ alfanumérico: confirmar se o PVA/leiaute vigente do LCDPR já aceita (o painel só alerta).
- DT_SIT_ESP no espólio: o painel trata como alerta; conferir no Manual se é obrigatório.
- Cópia do TXT real ainda na biblioteca de arquivos do projeto (aguardando "pode apagar").
- Lei nº 9.250/1995, art. 18: texto não conferido (fonte indisponível).

## Próximos passos
- Conferir os nomes dos campos da ficha com o programa IRPF do exercício (podem mudar a cada ano).
- Área e produção (R$/ha, R$/saca): virão do sistema Vértice no futuro.
- Cadastrar a tabela progressiva de cada novo ano em `TABELAS_ANUAIS` (`domain/irpf.ts`).
- Tributação mínima de altas rendas (Lei 15.270/2025) não é calculada: só alertada.

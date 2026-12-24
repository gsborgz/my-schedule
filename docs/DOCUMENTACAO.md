# My Schedule: documentação técnica

Este documento reúne o que foi construído até agora, as regras de negócio, as decisões de arquitetura (e o motivo de cada uma) e os problemas já encontrados, com suas soluções. Para instruções rápidas de instalação, veja o [README](../README.md).

---

## 1. Objetivo e requisitos

App **pessoal** de rotina, de um único usuário:

- Agenda com atividades por dia e horário, repetindo semanalmente ou a cada N dias.
- **Notificações push** no navegador e no celular, mesmo com o app fechado.
- Acesso por **uma senha única**, sem login de usuário nem criação de conta.
- Organizado em **módulos**. **Agenda**, **Lembretes** e **Gastos** estão prontos.

---

## 2. Stack e decisões principais

| Camada | Escolha | Por quê |
| --- | --- | --- |
| Frontend | React 19 + Vite, como **PWA** | O PWA é o que permite push no celular (no iPhone, só com o app instalado na Tela de Início). Não precisa de loja de apps. |
| Backend | Node 24 + Express 5 | É simples e roda na Vercel como função (`api/index.ts`) |
| Banco | **libSQL** (`@libsql/client`): **Turso** em produção, arquivo SQLite local no desenvolvimento | Mantém o SQL do SQLite. Em desenvolvimento não precisa de conta. A Vercel não tem disco persistente. |
| Push | Web Push com **VAPID** (`web-push` v4) | É padrão web, sem depender de Firebase SDK nem de outro serviço pago |
| Lembretes | Rota `/api/cron/reminders` chamada **a cada minuto** por um agendador externo (cron-job.org) | Funções da Vercel não ficam ligadas, então não dá para usar `setInterval`. O Cron da Vercel no plano Hobby só roda uma vez por dia. |
| Hospedagem | Vercel (plano Hobby) | Grátis, com HTTPS (obrigatório para push) e deploy pelo Git |
| Roteamento do frontend | Hash (`#/agenda`) | Não exige configurar fallback de SPA no servidor nem na CDN |
| Execução do TS no servidor | `tsx` local, com imports terminando em `.js` | A Vercel compila o TS e não aceita imports terminados em `.ts`. O `tsx` resolve `.js` → `.ts` no desenvolvimento. |
| Código compartilhado | Pasta `shared/` com TS puro, sem dependências | Regras usadas pelo servidor e pelo navegador (como a recorrência) ficam num lugar só, sem cópias que podem divergir. As duas `tsconfig` incluem a pasta. |

### Evolução da arquitetura

1. **Versão inicial:** servidor Node sempre ligado, `node:sqlite` em arquivo e `setInterval` disparando lembretes a cada 20s.
2. **Migração para a Vercel:** o banco passou para libSQL/Turso, o agendador virou uma rota de cron, e o Express foi separado em `app.ts` (rotas) e `index.ts` (só local).
3. **Correção do Turso:** a integração da Vercel criava uma branch vazia por deploy (seção 7.3). O app passou a usar variáveis próprias (`APP_DATABASE_*`) apontando para o banco principal.

---

## 3. Arquitetura

```
                 ┌───────────────────────── Vercel ─────────────────────────┐
 Navegador/PWA   │  CDN: dist/ (frontend, sw.js, manifest, ícones)          │
 ───────────────►│                                                          │
  /api/*         │  Função api/index.ts ──► server/app.ts (Express)         │──► Turso (banco principal)
                 └──────────────────────────────────────────────────────────┘
                                   ▲                         │
 cron-job.org ── a cada minuto ────┘ /api/cron/reminders     │ web-push (assinado com VAPID)
 (Authorization: Bearer CRON_SECRET)                         ▼
                                       Serviço de push (Google FCM / Apple / Mozilla)
                                                             │
                                                             ▼
                                     Service worker (sw.js) ──► notificação no aparelho
```

### Estrutura de pastas

```
api/index.ts              Entrada da Vercel: exporta o app Express
server/
  env.ts                  Carrega .env (só se existir), importado antes de tudo
  config.ts               Lê e valida as variáveis de ambiente; escolhe o banco
  app.ts                  Rotas: sessão, cron, módulos (exportado)
  index.ts                Servidor LOCAL: serve dist/ e roda o agendador a cada 30s
  auth.ts                 Senha única, cookie assinado, limite de tentativas
  db.ts                   Cliente libSQL, schema, migrações, tabela meta
  activities.ts           CRUD e validação das atividades (Agenda)
  reminders.ts            CRUD, envio e ações da notificação (Lembretes)
  finance.ts              Gastos e ganhos: recorrentes, valores por mês e avulsos (Gastos)
  scheduler.ts            Jobs do cron: lembretes da Agenda + runDueReminders
  time.ts                 localTime(): data/hora no fuso APP_TIMEZONE
  push.ts                 Inscrições push, envio e diagnóstico
client/
  index.html
  public/sw.js            Service worker: mostra a notificação e trata os botões (Feito/Adiar)
  public/manifest.webmanifest, public/icons/
  src/App.tsx             Controla login/logout
  src/modules.tsx         Registro dos módulos
  src/components/         Layout, Login, Modal, NotificationPanel, Icons
  src/lib/api.ts          Cliente HTTP
  src/lib/push.ts         Ativar/desativar push no navegador
  src/lib/days.ts         Datas e semana; adapta Date → shared/recurrence
  src/lib/money.ts        Formatação de dinheiro e contas com meses
  src/modules/agenda/     AgendaPage, ActivityForm
  src/modules/gastos/     FinancePage, FinanceForm, MonthValueForm, MoneyInput, summary (totais e cores), cycle (ciclo do Transporte)
  src/modules/lembretes/  RemindersPage, ReminderForm
shared/
  recurrence.ts           Regras de repetição (occursOn): fonte única, usada pelo servidor e pelo frontend
  finance.ts              Categorias dos gastos
scripts/
  setup.mjs               Gera/completa o .env (não sobrescreve valores)
  gen-icons.mjs           Gera os PNGs do PWA sem dependências
vercel.json               Build, rewrite /api/* → /api, cabeçalhos do sw.js
```

---

## 4. Autenticação

- **Senha única** em `APP_PASSWORD`. A comparação é feita sobre os hashes SHA-256, com `timingSafeEqual`.
- **Sessão:** cookie `ms_session`, com `httpOnly`, `sameSite=lax` e `secure` em HTTPS. Dura **90 dias**.
  - O valor é `<expiração>.<HMAC-SHA256(expiração, SESSION_SECRET)>`. É **stateless**: não fica guardado no banco.
  - O logout só apaga o cookie. Para **derrubar todas as sessões**, troque o `SESSION_SECRET`.
- **Limite de tentativas:** 10 a cada 15 min por IP. Fica em memória, então na Vercel vale por instância da função. É uma proteção básica, não absoluta.
- **Rotas públicas:**
  - `GET /api/session`, `POST /api/login` e `POST /api/logout`;
  - `/api/cron/reminders`, protegida pelo `CRON_SECRET`;
  - `POST /api/reminders/:id/action`, protegida por um token assinado que vale só para aquele lembrete (seção 6).

  Todas as outras rotas `/api/*` exigem sessão.
- **Token de ação:** `signScope("reminder:<id>")` = HMAC com o `SESSION_SECRET`. Ele vai dentro do push para que os botões da notificação funcionem mesmo sem cookie. Não expira, mas só permite concluir ou adiar aquele lembrete. Trocar o `SESSION_SECRET` invalida os tokens das notificações já enviadas.
- No frontend, qualquer resposta 401 dispara o evento `auth:expired` e o app volta para a tela de login.

---

## 5. Módulo Agenda

### 5.1 Modelo de atividade

| Campo | Regra |
| --- | --- |
| `title` | Obrigatório, até 120 caracteres |
| `notes` | Opcional, até 2000 caracteres |
| `repeatType` | `weekly` (dias da semana) ou `interval` (a cada N dias) |
| `days` | `weekly`: lista de 0 a 6 (**0 = domingo**), pelo menos um dia. `interval`: `[]` |
| `startDate` | `interval`: `YYYY-MM-DD`, data da primeira ocorrência. `weekly`: `null` |
| `intervalDays` | `interval`: de 1 a 365. `weekly`: `null` |
| `startTime` | `HH:MM`, obrigatório |
| `endTime` | `HH:MM` opcional. Se informado, precisa ser **maior** que o início. Não há atividade que passe da meia-noite. |
| `remindBefore` | Minutos de antecedência (0 = na hora, máximo 1440). `null` = sem lembrete |
| `color` | `#rrggbb`. Se for inválida, vira `#6366f1` |
| `enabled` | Se for falso, a atividade aparece apagada na agenda e **não gera lembrete** |

A validação é feita no **servidor** (`server/activities.ts`). O formulário só guia o preenchimento.

### 5.2 Recorrência

A regra fica num lugar só, `shared/recurrence.ts`, a função `occursOn(regra, "YYYY-MM-DD", diaDaSemana)`. Dois lados a usam:
- **Servidor:** o agendador decide se envia o lembrete.
- **Frontend:** a agenda decide em quais dias a atividade aparece. O cálculo é feito no navegador para que a navegação entre semanas seja instantânea. O `client/src/lib/days.ts` só converte o `Date` local para data e dia da semana.

- `weekly`: a atividade ocorre se o dia da semana da data está em `days`.
- `interval`: a atividade ocorre se `data >= startDate` e `(data − startDate) em dias % intervalDays === 0`. A diferença é calculada em UTC sobre datas puras, para não sofrer com fuso nem horário de verão.

### 5.3 Interface

- **Desktop (> 1000px):** a semana inteira em 7 colunas, de segunda a domingo.
- **Celular e tablet:** um dia por vez, com abas no topo. Cada aba mostra o dia da semana, o dia do mês e um ponto quando há atividades. Há um botão flutuante "+".
- **Navegação** entre semanas com ‹ › e um botão "Hoje".
- **Cards:**
  - Mostram horário, título, observações, repetição (🔁) e lembrete (🔔).
  - A atividade em andamento ganha o selo **"agora"**; as que já passaram ficam esmaecidas.
  - Clicar num card abre a edição.
- **Formulário:**
  - Seletor de repetição: "Dias da semana" ou "A cada N dias".
  - Atalhos de dias: Seg a Sex, Fim de semana e Todos.
  - Prévia das próximas datas no modo "a cada N dias".
  - Botão ✕ para limpar o término, porque o seletor de hora do celular não tem como apagar.

O frontend usa o **fuso do navegador** para "hoje" e "agora". O servidor usa o `APP_TIMEZONE`. Os dois são considerados iguais (America/Sao_Paulo).

---

## 5B. Módulo Lembretes

Itens **avulsos**, que acontecem uma vez só. O que se repete fica na Agenda.

### 5B.1 Modelo

| Campo | Regra |
| --- | --- |
| `title` | Obrigatório, até 120 caracteres |
| `notes` | Opcional, até 2000 caracteres |
| `dueDate` | `YYYY-MM-DD`, opcional |
| `dueTime` | `HH:MM`, opcional. **Exige `dueDate`.** |
| `doneAt` | ISO de quando foi concluído, ou `null` |
| `notified_at` (só no banco) | Quando o push foi enviado. Também é marcado ao salvar um horário já passado. |

### 5B.2 Regras de notificação

- **Quando há push:** só com **data e hora**. Com só a data, o lembrete aparece em "Hoje" naquele dia, sem push.
- **Atraso:** o envio acontece **mesmo atrasado**. Se o cron ficar fora do ar, o lembrete sai quando ele voltar. A Agenda só olha os últimos 5 minutos, porque lembrete de atividade recorrente perde o sentido depois; um lembrete avulso ainda vale.
- **Horário no passado:** ao salvar um horário estritamente **anterior ao minuto atual**, o `notified_at` é preenchido e **não há push retroativo**. O item aparece como atrasado. Um horário igual ao minuto atual ainda é enviado.
- **Ao editar:** o `notified_at` é recalculado. Mudar para um horário futuro faz o lembrete notificar de novo.
- **Deduplicação:** `UPDATE ... SET notified_at = ? WHERE id = ? AND notified_at IS NULL`, feito antes do envio. Se não alterou nenhuma linha, outra execução já enviou.
- **Concluir ou reabrir:** não mexe no `notified_at`, então reabrir não dispara push de novo.

### 5B.3 Botões da notificação

O push leva:
- `actions`: **✓ Feito** e **Adiar 15 min**;
- `requireInteraction: true`: a notificação fica na tela até você interagir;
- `actionUrl` e `actionToken`.

Fluxo:
1. O `sw.js` recebe o clique num botão e faz `POST /api/reminders/:id/action` com `{ action, token }`, **sem abrir o app**.
2. **done:** preenche `done_at`.
3. **snooze:** define data e hora como agora + `SNOOZE_MINUTES` (15) no fuso do app, limpa `notified_at` e `done_at`, e o cron envia de novo.
4. O SW avisa as abas abertas (`postMessage({ type: 'data-changed' })`), que recarregam a lista.
5. Se a requisição falhar, o SW abre o app.

**No iPhone** o iOS não mostra os botões; tocar na notificação só abre o app.

### 5B.4 Interface

- **Grupos:** **Atrasados** (data passada ou hoje com hora passada, em vermelho), **Hoje**, **Próximos**, **Sem data** e **Concluídos**. Os concluídos ficam recolhidos e o servidor devolve só os dos últimos 30 dias.
- **Ordenação:** por data e hora. No mesmo dia, os itens sem hora vêm depois dos com hora.
- **Adição rápida:** um campo no topo; Enter cria um lembrete sem data.
- **Formulário:**
  - atalhos **Hoje**, **Amanhã** e **Em 1 hora**, mais "Sem data" para limpar;
  - a hora fica desabilitada até haver data;
  - um aviso explica se vai haver notificação.
- **Atualização:** a lista recarrega ao voltar o app para o primeiro plano e ao receber a mensagem do SW.

### 5B.5 API (com sessão)

| Método e rota | Ação |
| --- | --- |
| `GET /api/reminders` | Pendentes + concluídos nos últimos 30 dias |
| `POST /api/reminders` | Cria |
| `PUT /api/reminders/:id` | Edita (título, notas, data, hora) |
| `PATCH /api/reminders/:id/done` | `{ done: boolean }`: conclui ou reabre |
| `DELETE /api/reminders/:id` | Exclui |
| `POST /api/reminders/:id/action` | **Sem sessão**, com token: `{ action: 'done' \| 'snooze', token }` |

---

## 5C. Módulo Gastos

Compara o que será gasto no mês com o que estará disponível e mostra a sobra.

### 5C.1 Regras

- **Unidades:** valores em **centavos** (inteiros) e meses em `YYYY-MM`.
- **Tipos:** `expense` (gasto) ou `income` (ganho líquido). Cada um pode ser **mensal** ou **avulso** (só um mês).
- **Mensal:** vale a partir do mês em que foi cadastrado. Tem `minAmount` e `maxAmount`; valor fixo é quando os dois são iguais. Só gastos podem ter faixa.
- **Mudança de valor:** vale do mês exibido **em diante** e substitui os valores de reajustes posteriores. Os meses anteriores não mudam. Nome, categoria e observações valem para todos os meses.
- **Categoria:** opcional e só para gastos. A lista é fixa e fica em `shared/finance.ts`: Casa, Contas, Alimentação, Transporte, Saúde, Cursos, Entretenimento, Compras e Outros. O banco guarda o `id`, então o nome exibido pode mudar, mas um `id` em uso não deve ser trocado nem removido. `null` = sem categoria.
- **Filtro por categoria:** fica na coluna Gastos e oferece só as categorias usadas no mês, mais "Sem categoria". Muda a lista e o total da coluna, mas não o resumo do topo. Transporte não aparece nele porque tem coluna própria. O filtro se mantém ao trocar de mês e volta a "Todas" ao reabrir a página. Ao adicionar pela coluna com um filtro ativo, a categoria já vem selecionada.
- **Total no rodapé:** as colunas Gastos e Transporte repetem o total no fim da lista. O de Gastos segue o filtro ativo e mostra o nome da categoria; o de Transporte considera o ciclo atual, sem os ocultos.
- **Transporte:** gastos com a categoria Transporte (`transport`), mensais ou avulsos, aparecem numa **coluna própria**, com a data e hora em que foram salvos pela primeira vez (`created_at`, exibido no fuso do navegador). Editar não muda essa data. Eles somam no total da coluna Transporte, e não no da coluna Gastos, mas entram normalmente no "Vou gastar" do mês. A divisão fica em `columnOf` (`summary.ts`).
- **Ciclo do Transporte (`cycle.ts`):** todo **dia 4**, à 0h no fuso do navegador, os avulsos de transporte já salvos são ocultados e a lista passa a mostrar só os salvos dali em diante, até o próximo dia 4.
  - Vale só no **mês atual**; os outros meses mostram tudo. Itens mensais não são ocultados.
  - É só exibição: os ocultos **continuam no "Vou gastar"** e podem ser abertos em "Antes de 04/MM". O total da coluna considera o ciclo.
  - Do dia 1 ao 3, a coluna mostra também os gastos do mês anterior que ainda estão no ciclo, com "conta em <mês>". Eles entram no total da coluna, mas não no do mês atual.
- **Valor do mês:** o valor real de um item mensal naquele mês (a conta chegou, o salário veio diferente). Pode sair da faixa, e 0 significa que não houve. Voltar ao valor cadastrado apaga o registro.
- **Inativo:** um gasto inativo continua na lista, mas **não entra em nenhum total**. No mensal, vale do mês exibido em diante, até ser reativado; os meses anteriores não mudam. O estado fica em `finance_recurring_values.active`, junto do valor vigente. No avulso, vale para o próprio item. A tela só oferece a opção para gastos.
- **Encerrar:** o item some do mês exibido em diante e os anteriores são mantidos. **Excluir** apaga de todos os meses.

### 5C.2 Totais e cores (`client/src/modules/gastos/summary.ts`)

- **Gasto previsto:** um gasto variável sem valor informado entra pelo **máximo** da faixa, para a sobra não ser otimista. A tela mostra também quanto seria no mínimo.
- **Disponível:** soma dos ganhos do mês. A sobra de um mês **não** passa para o seguinte.
- **Cor:** contínua, pela razão gasto ÷ disponível. Verde até 50%, laranja em 80% e vermelho a partir de 100%. Gasto sem nenhum ganho também é vermelho.
- **Texto do nível:** Folga tranquila (< 70%), Atenção (< 90%), No limite (até 100%) e Acima do disponível.

### 5C.3 API (com sessão)

| Método e rota | Ação |
| --- | --- |
| `GET /api/finance/:month` | Itens mensais (com o valor vigente) e avulsos do mês |
| `POST /api/finance/recurring` | Cria um item mensal a partir de `month` |
| `PUT /api/finance/recurring/:id` | Edita; o valor muda de `month` em diante |
| `PUT /api/finance/recurring/:id/months/:month` | `{ amount }`: valor real do mês; `null` desfaz |
| `PATCH /api/finance/recurring/:id/active` | `{ month, active }`: ativa ou inativa de `month` em diante |
| `PATCH /api/finance/one-offs/:id/active` | `{ active }`: ativa ou inativa um avulso |
| `POST /api/finance/recurring/:id/end` | `{ month }`: encerra a partir do mês |
| `DELETE /api/finance/recurring/:id` | Exclui de todos os meses |
| `POST /api/finance/one-offs`, `PUT` e `DELETE /api/finance/one-offs/:id` | CRUD dos avulsos |

---

## 6. Notificações push

### 6.1 Fluxo de inscrição (`client/src/lib/push.ts`)

1. O service worker `/sw.js` é registrado ao abrir o app.
2. O usuário toca no sino e em "Ativar". O navegador pede permissão.
3. O app busca a chave pública em `GET /api/push/public-key` e chama `pushManager.subscribe`.
4. A inscrição (endpoint + chaves) é enviada para `POST /api/push/subscribe`. O servidor faz um upsert por endpoint.
5. Sempre que o painel verifica o status, a inscrição é **reenviada**. É uma operação idempotente que recupera o caso de o banco ter sido recriado.
6. Se a inscrição existente usa **outra chave VAPID**, o app a desfaz e cria uma nova.

### 6.2 VAPID

- É um **par de chaves** gerado junto (`npx web-push generate-vapid-keys` ou `npm run setup`). Não pode ser um texto aleatório.
- A chave **pública** vai para o navegador. A **privada** fica só no servidor e assina cada envio.
- O `VAPID_SUBJECT` é um contato, `mailto:...` ou `https://...`, enviado ao serviço de push.
- **Nunca troque o par em produção** depois que houver aparelhos inscritos: cada um teria que reativar o push.

### 6.3 Envio (`server/push.ts`)

- O envio vai para **todos** os aparelhos inscritos, com `TTL` de 30 min e `urgency: high`.
- Respostas **404 ou 410** removem a inscrição, porque ela expirou ou foi cancelada.
- Os erros são devolvidos ao "Enviar teste" com o serviço, o código e a mensagem, o que ajuda no diagnóstico.

### 6.4 Agendador (`server/scheduler.ts`)

A cada chamada do cron, `runScheduledJobs(now)` executa:
1. `runActivityReminders(now)`: lembretes das atividades da **Agenda**, detalhados abaixo;
2. `runDueReminders(now)`: itens do módulo **Lembretes** já vencidos e não notificados (seção 5B.2);
3. grava `meta.last_cron_run`, que aparece no painel como "Agendador: última execução há X min".

A resposta da rota é `{ agenda: [...títulos], reminders: [...títulos] }`.

O horário local vem de `server/time.ts` (`localTime()`, no fuso `APP_TIMEZONE`).

`runActivityReminders(now)` pode ser chamado quantas vezes for preciso e não duplica envios:

1. Considera os **últimos 6 minutos**: o atual mais 5 para trás (`LOOKBACK_MINUTES = 5`). Assim, atrasos ou execuções puladas do cron externo não perdem lembretes.
2. Para cada atividade ativa com lembrete e cada minuto `t` dessa janela, calcula a ocorrência que começaria em `t + remindBefore`, no fuso `APP_TIMEZONE`. Se o horário bate com `startTime` e `occursOn` é verdadeiro para aquela data, o lembrete é devido.
   - Calcular pela data da ocorrência faz o lembrete de um evento às **00:05**, com 10 min de antecedência, disparar às **23:55 do dia anterior**.
3. **Deduplicação:** antes de enviar, faz `INSERT OR IGNORE` em `notification_log (activity_id, fire_key)`, com `fire_key = "YYYY-MM-DDTmmmm"` (data e minuto do disparo). Se a linha já existia, não envia.
4. Na virada de cada hora, apaga entradas do `notification_log` com mais de 7 dias.

**Quem chama:**
- **Produção:** cron-job.org, a cada minuto, em `GET https://<app>/api/cron/reminders` com `Authorization: Bearer <CRON_SECRET>`. Sem o cabeçalho certo, a rota responde 401. Se o `CRON_SECRET` não estiver definido, responde 503.
- **Local:** o próprio `server/index.ts` chama a cada 30s.

### 6.5 Painel de notificações (sino)

O painel mostra:
- o status no aparelho atual: ativadas, desativadas, bloqueadas, sem suporte, precisa instalar (iOS) ou sem HTTPS;
- os botões Ativar, Enviar teste e Desativar;
- um diagnóstico com os **aparelhos inscritos** e o **agendador**, que fica em alerta se não rodou nos últimos 5 minutos.

---

## 7. Banco de dados

### 7.1 Tabelas (`server/db.ts`)

| Tabela | Uso |
| --- | --- |
| `activities` | Atividades da agenda. `days` guarda um JSON. |
| `push_subscriptions` | `endpoint` (chave primária), `keys` (JSON), `user_agent` |
| `notification_log` | `(activity_id, fire_key)`: lembretes de atividades já enviados |
| `reminders` | Módulo Lembretes: `title`, `notes`, `due_date`, `due_time`, `notified_at`, `done_at` |
| `finance_recurring` | Módulo Gastos: itens mensais, com `kind`, `start_month` e `end_month` |
| `finance_recurring_values` | `(recurring_id, from_month)`: faixa de valor e estado (`active`) vigentes a partir de um mês |
| `finance_month_values` | `(recurring_id, month)`: valor real de um item mensal em um mês |
| `finance_one_offs` | Gastos e ganhos avulsos de um mês |
| `meta` | Chave/valor: `last_cron_run`. Também há `db_id` e `db_created_at`, sobras de um diagnóstico removido, que podem ser apagadas. |

### 7.2 Migrações

- `ensureSchema()` roda uma vez por instância, antes de qualquer rota `/api`.
- Executa os `CREATE TABLE IF NOT EXISTS` e depois compara o `PRAGMA table_info` de cada tabela de `ADDED_COLUMNS` com as colunas esperadas, aplicando `ALTER TABLE ADD COLUMN` no que faltar. Foi assim que `repeat_type`, `start_date`, `interval_days` (Agenda), `category` e `active` (Gastos) entraram sem perder dados.
- **Para adicionar uma coluna nova:** inclua em `ADDED_COLUMNS`, na tabela certa, com um valor padrão compatível com as linhas existentes. Nunca altere ou remova colunas por esse mecanismo.

### 7.3 Qual banco é usado (`server/config.ts`)

A escolha segue esta ordem de prioridade:

1. **`APP_DATABASE_URL` + `APP_DATABASE_TOKEN`**: o banco **principal** do Turso. É o que se **usa em produção**, configurado só no ambiente Production.
2. `TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN`: criadas pela integração.
3. `file:data/app.db`: só no desenvolvimento local.

Na Vercel (`VERCEL` definida), se não houver banco remoto, o app **para com erro** em vez de usar o disco temporário.

> **Incidente: dados sumindo a cada deploy.** A integração Turso do Marketplace da Vercel cria uma **branch nova e vazia (`dpl-...`) a cada deploy** e aponta `TURSO_DATABASE_URL` para ela. O banco principal (`database-blue-desert`) ficava vazio e cada deploy começava do zero.
>
> **Solução:** as variáveis próprias `APP_DATABASE_*`, apontando para o banco principal. Elas não são alteradas pela integração.
>
> **Pendente:** desconectar o projeto da integração Turso na Vercel (**Disconnect**, nunca **Delete**) para parar de criar branches, porque cada branch conta no limite de bancos do plano grátis. Depois, apagar as branches `dpl-...` antigas.

---

## 8. Frontend

- **Módulos:** registrados em `client/src/modules.tsx` com `{ id, label, icon, component?, soon? }`. A rota é `#/<id>`, e módulos com `soon` mostram "em construção".
- **Layout:**
  - **Desktop:** os módulos ficam no cabeçalho.
  - **Celular (≤ 720px):** os módulos viram uma barra fixa no rodapé, e o cabeçalho mostra o nome do app, o sino e o botão sair.
- **Estilo:**
  - Um único arquivo, `client/src/styles.css`, com variáveis CSS.
  - Tema claro/escuro automático pelo `prefers-color-scheme`.
  - Respeita as áreas seguras do celular (`env(safe-area-inset-*)`).
- **PWA:**
  - O `manifest.webmanifest` usa `display: standalone` e `start_url: /#/agenda`.
  - Os ícones são gerados por `npm run icons`.
  - O `sw.js` não faz cache, só trata push e clique na notificação. Ele é servido com `Cache-Control: no-cache` para que as atualizações cheguem logo.

---

## 9. Deploy e configuração

### 9.1 Variáveis de ambiente

| Variável | Local | Vercel (Production) | Observação |
| --- | --- | --- | --- |
| `APP_PASSWORD` | ✅ | ✅ | Senha de acesso |
| `SESSION_SECRET` | ✅ | ✅ | Aleatório. Trocar derruba as sessões. |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | ✅ | ✅ | Par gerado junto. Não trocar em produção. |
| `VAPID_SUBJECT` | ✅ | ✅ | `mailto:` ou `https://` |
| `APP_TIMEZONE` | ✅ | ✅ | `America/Sao_Paulo`. Os servidores da Vercel rodam em UTC. |
| `CRON_SECRET` | ✅ | ✅ | Aleatório. O mesmo valor vai no cabeçalho do cron-job.org. |
| `APP_DATABASE_URL` / `APP_DATABASE_TOKEN` | — | ✅ | Banco **principal** do Turso |
| `TURSO_*` | — | (integração) | Não usar. Veja a seção 7.3. |
| `PORT`, `DATA_DIR` | opcional | — | Só local |

O `npm run setup` gera ou completa o `.env` local. O `.env` está no `.gitignore`; só o `.env.example` vai para o Git.

### 9.2 Vercel

O `vercel.json` define:
- **Build:** framework `vite`, `buildCommand: npm run build` e `outputDirectory: dist`.
- **API:** o rewrite `/api/(.*)` → `/api` manda todas as rotas da API para a função `api/index.ts`.
- **Service worker:** `/sw.js` com `no-cache`.

### 9.3 Custos (plano gratuito)

- **Turso grátis:** uso estimado de ~1 milhão de linhas lidas e ~50 mil escritas por mês, muito abaixo dos limites. O único risco é o limite de quantidade de bancos, causado pelas branches por deploy (seção 7.3).
- **Vercel Hobby:** ~43 mil chamadas de cron por mês, bem dentro do limite.
- **cron-job.org:** grátis.
- Os limites exatos dos planos mudam com o tempo. Confira nos sites de cada serviço.

---

## 10. Desenvolvimento local

```bash
npm install
npm run setup -- "minha-senha"   # gera .env (não sobrescreve valores existentes)
npm run dev                      # API (tsx watch) em :3000 + Vite em :5173 (proxy /api)
npm run typecheck                # tsc do client e do server
npm run build                    # gera dist/
npm start                        # serve dist/ + API em :3000, com agendador local
```

- Localmente o banco é `data/app.db` (no `.gitignore`) e não precisa de conta no Turso.
- O push funciona em `localhost` sem HTTPS. Para testar no celular, use um túnel HTTPS (ex.: `cloudflared`).

---

## 11. Problemas já resolvidos (referência)

| Problema | Causa | Solução |
| --- | --- | --- |
| Os dados sumiam a cada deploy | A integração Turso cria uma branch vazia por deploy | `APP_DATABASE_*` apontando para o banco principal (seção 7.3) |
| No celular, os botões do topo sumiam e o menu de módulos aparecia em cima | O `backdrop-filter` do cabeçalho faz o `position: fixed` dos filhos ficar relativo a ele | No celular, o cabeçalho fica sem `backdrop-filter` |
| "Registration failed - push service error" | O Brave desativa o push do Google por padrão | Ativar "Use Google services for push messaging" em `brave://settings/privacy`. O app agora explica isso ao usuário. No Android, usar o Chrome para instalar o PWA. |
| Não era possível apagar o horário de término | O seletor de hora do celular não tem opção de limpar | Botão ✕ ao lado do campo |
| `web-push` sem export default | A v4 é ESM e só tem exports nomeados | `import * as webpush from 'web-push'` |
| Teste de horário errado no Windows | O `TZ` do Git Bash não tem a base de fusos e cai em UTC | Calcular horários com `Intl` pelo Node |

---

## 12. Pendências e próximos passos

- [ ] Desconectar o projeto da integração Turso na Vercel e apagar as branches `dpl-...`.
- [ ] Apagar `db_id` e `db_created_at` da tabela `meta` (opcional).
- [ ] Tipo de repetição **"uma vez só"** (evento em data específica).
- [ ] Atividades que passam da meia-noite (hoje, o término precisa ser maior que o início).

### Como adicionar um módulo

1. Crie `client/src/modules/<nome>/<Nome>Page.tsx` e registre em `client/src/modules.tsx` (removendo o `soon`).
2. Se precisar de dados:
   - crie `server/<nome>.ts` exportando um `Router`;
   - adicione as tabelas ao `SCHEMA` em `server/db.ts`;
   - monte o router em `server/app.ts`, **depois** de `app.use('/api', requireAuth)`.
3. Use imports com extensão `.js` no servidor, por exemplo `import { db } from './db.js'`.
4. Se uma regra precisar valer no servidor e no navegador (cálculo de datas, formatação de valores…), coloque-a em `shared/`:
   - TS puro, sem importar nada de `server/` ou `client/` nem bibliotecas de Node ou do navegador;
   - importe no servidor com `../shared/<arquivo>.js` e no cliente sem extensão.

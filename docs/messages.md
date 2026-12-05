# User-facing messages

Errors, notices, progress lines and validation messages are written as a system
reports, not as a person talking. They stay in Portuguese (see AGENTS.md,
Language).

## Pattern

```
<Sistema>: <o que aconteceu> (<código ou contexto>). <Consequência>. <Ação, se houver>.
```

- `Sistema` is the source or the part that failed: `Smiles`, `Seats Aero`,
  `Portal`, `Planilha`, `Fila`. Leave it out when the screen already says it
  (a field error under its own field).
- Impersonal, present tense, one or two sentences.
- Facts stay: HTTP status, date, route, field name, env var, Akamai reference.
  A shorter message never drops the detail that explains the failure.
- The action is a standard one: "Tente novamente em alguns minutos",
  "Confira X no .env", "Use a busca completa".

## Never

- First or second person: "Marquei", "você", "a gente".
- Colloquial wording: "do lado dele", "Não deu para", "Ninguém fez", "parece".
- Backstory and narration: why the code was written that way goes in a comment
  or in `docs/`, not in the message.
- Filler: "então", "por exemplo", "vale", "aí".

## Three states, three wordings

The wording must keep apart what AGENTS.md keeps apart:

| State | Wording |
|---|---|
| Error | `Smiles: erro 503 em 2026-12-07.` The search failed. |
| Partial | `Cobertura parcial: 3 dia(s) não consultados.` The result is incomplete. |
| No availability | `Nenhuma disponibilidade encontrada nesse período.` The search ran and found nothing. |
| Not queried | `Cabine não pesquisada: …` / `Smiles não consultada: …` Nothing was asked. |

## Before and after

| Before | After |
|---|---|
| O Smiles falhou do lado dele para 2026-12-07, mesmo tentando de novo (452: …). | Smiles: erro 452 em 2026-12-07 após 2 novas tentativas (…). |
| O Smiles falhou do lado dele em 2026-12-07. Tentando de novo (1/2). | Smiles: erro 452 em 2026-12-07. Nova tentativa (1/2). |
| Ninguém fez o login na Qatar em 10 min. A busca não foi feita. | Qatar: login não concluído em 10 min. Busca cancelada. |
| Não deu para ler a fila. | Falha ao ler a fila. |
| Marquei a Iberia no alerta com o valor da busca. | Iberia incluída no alerta com o valor da busca. |
| O servidor não respondeu e a busca não começou. Se ele estiver atualizando, tente de novo em alguns segundos. | Servidor sem resposta. Busca não iniciada. Tente novamente em alguns segundos. |

## What does not change

These are contracts, not messages:

- the alert captions in `src/outputs/alerts.ts`, which the portal reads
- the date text from `formatDatesByMonth` and the copied section `text`
- the spreadsheet column headers
- the portal field names

The screen help ("Como funciona" and the form hints) explains how a tool works,
so it can be longer, but follows the same tone.

# Recarga automática no `npm run dev` e ajustes de configuração

Data: 2026-12-07 · Status: aprovado

## Por quê

Com o `npm run dev` aberto, toda mudança tem que aparecer sozinha, seja na interface,
seja no servidor (por exemplo o sistema de tradução), sem fechar e abrir nada.

## Como está hoje (medido ao vivo, editando arquivos)

- Interface: o HMR do Vite aplica em 0,3 s, sem recarregar a página.
- Servidor (`server.ts`, `src/lib/*` usados por ele, incluindo `translation.ts`,
  `deeplTranslate.ts` e `serverDeeplTransport.ts`): o `tsx watch` reinicia o processo em
  cerca de 1,5 s e o cliente do Vite recarrega a página quando o servidor volta. Os
  caches de tradução do servidor ficam na memória e são zerados no reinício.
- `vite.config.ts` e `index.html`: o Vite aplica sozinho.

Dois defeitos:

1. **Página em branco após dois reinícios seguidos.** Se um segundo arquivo do servidor
   é salvo enquanto a página recarrega do primeiro reinício, a página fica em branco e
   não volta sozinha. O cliente do Vite só espera e recarrega quando perde uma conexão
   que já estava aberta; se a primeira conexão falha, ele desiste.
2. **`.env` só vale na primeira mudança.** O `server.ts` registra o recarregamento do
   `.env` no `watcher` do Vite, mas cada reinício interno do Vite troca o `watcher`
   (`Object.assign(server, newServer)`), e o ouvinte fica no antigo.

## Objetivos

- Toda mudança de interface ou de servidor aparece sem ação manual, inclusive depois de
  salvamentos em sequência.
- Toda mudança no `.env` vale.

## Fora do escopo

- Código Android nativo (`android/`): continua exigindo um APK novo.
- Trocar o carregamento do servidor para o Vite (módulos do servidor sem reinício).

## Nada pode piorar

- Nenhuma mudança no APK, no `dist/` ou no modo produção.
- Nenhuma recarga em loop; o HMR da interface continua sem recarregar a página.
- Com `DISABLE_HMR=true` (AI Studio) nada recarrega sozinho, como hoje.

## Abordagens

- **A, escolhida: vigia de recarga no modo dev.** O servidor gera um identificador a cada
  início e o coloca na página, num script simples dentro do HTML que não depende do
  Vite. A página mantém uma conexão Server-Sent Events com o servidor e recarrega quando
  o identificador muda. Funciona mesmo com a página em branco.
- B, descartada: atrasar os reinícios (por exemplo nodemon com `--delay`). Diminui as
  colisões, mas salvamentos com alguns segundos de intervalo ainda colidem, e não
  recupera uma página que já ficou em branco.
- C, descartada: carregar o código da API pelo Vite (`ssrLoadModule`), sem reiniciar o
  processo. Exige reestruturar como o `server.ts` carrega os 63 arquivos que usa, e
  mudanças no próprio `server.ts` continuariam pedindo reinício.

## Design

- `src/lib/serverDevReload.ts` (só servidor, como os outros `server*`):
  - rota `GET /__anisync/dev-reload` em Server-Sent Events, que envia o identificador com
    `retry` curto e mantém a conexão aberta;
  - função que injeta no HTML o script do vigia, com o identificador da instância que
    gerou a página. O script reconecta sozinho se a conexão for encerrada de vez e só
    recarrega quando recebe um identificador diferente.
- `server.ts`, só no ramo de desenvolvimento e com HMR ligado: registra a rota antes do
  middleware do Vite e injeta o script no HTML.
- `.env`: o `npm run dev` passa a observar o `.env` (`--include ".env"` no `tsx watch`),
  o que reinicia o processo e relê tudo. Sai do `server.ts` o ouvinte no `watcher` do
  Vite.

## Outras decisões

- `npm start`: consertar, não remover. Ele é o único jeito de rodar o modo produção
  (`dist/` + API); o `npm run preview` não tem a API. Um script pequeno liga
  `NODE_ENV=production` e carrega o `server.ts` pelo tsx (`tsx/esm/api`), sem mexer nos 33
  imports sem extensão. Se o `dist/` não existir, ele avisa para rodar o build.
- `.env.example`: tirar `GEMINI_API_KEY` e `APP_URL` (nada usa) e documentar as variáveis
  opcionais lidas pelo código: `PORT`, `VITE_USE_POLLING`, `DISABLE_HMR`, `ARIA2C_PATH`,
  `YTDLP_PATH`.
- `.gitleaks.toml`: incluir `tests/fixtures/topanimes/` na lista de exceções, como os
  outros snapshots públicos do TopAnimes. Em clones rasos, esses snapshots aparecem como
  adicionados no commit de corte e geram falsos positivos.
- Prettier: não formatar os 171 arquivos agora.
- Sem mudança: campo `engines`, `npm install` no CI e `bun.lock`.

## Fica a critério de quem implementa

- Nomes internos e a forma exata dos testes unitários do vigia.

## Como saber que funcionou

- Testes unitários do vigia: script injetado, rota SSE, recarga só com identificador
  diferente, reconexão.
- Teste ao vivo: dois salvamentos seguidos em arquivo do servidor, e a página volta
  sozinha com o HMR funcionando; página parada não recarrega à toa; mudança no `.env`
  reinicia o servidor.
- `npm start` serve a página e a API em modo produção.
- Clone raso: o gitleaks não acusa os snapshots.

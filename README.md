# Palco

Espaço de trabalho local para agentes de código. Terminais com Claude Code, Codex, Muse, OpenCode, Gemini ou um shell ficam lado a lado num canvas infinito, junto com notas em Markdown e portais de navegador. Você liga os cards com cordas, e os agentes ligados conversam entre si pela CLI `palco`.

Tudo roda na sua máquina, em `http://127.0.0.1:4747`, como um serviço que sobe no login e reinicia sozinho se cair. Não há conta nem telemetria. Os dados ficam em `~/.palco` (JSON e Markdown). Duas coisas falam com a internet: os próprios agentes que você abre e, se você cadastrar uma chave, a [ajuda da NVIDIA no Shell](#nvidia-no-shell).

## Instalar (macOS)

Precisa de Node 20+, git e, para os portais, Google Chrome.

```bash
git clone https://github.com/Lopesloro/palco.git && cd palco && ./scripts/install.sh
```

O script compila, copia o app para `~/.palco/app`, registra o serviço do launchd (`app.palco.server`), cria o comando `palco` em `~/.local/bin` e instala a skill dos agentes em `~/.claude/skills/palco` (e `~/.codex/skills/palco`, se existir). Para atualizar, rode o mesmo script.

Depois disso, um comando abre tudo:

```bash
palco
```

| Comando | O que faz |
|---|---|
| `palco` | sobe o serviço se preciso e abre o navegador |
| `palco status` | mostra se está no ar |
| `palco doctor` | confere Node, agentes instalados, Chrome e serviço |
| `palco logs` / `palco logs -f` | log do serviço |
| `palco stop` / `start` / `restart` | controla o serviço |
| `palco uninstall` | remove o serviço (os dados ficam em `~/.palco`) |

## Primeiros passos

1. **Abra:** `palco` no terminal. O navegador abre o canvas.
2. **Escolha o workspace** na barra lateral (ou `+` ao lado de Workspaces), apontando para a pasta do projeto.
3. **Adicione agentes** na barra de cima, com um clique cada. Cada um é um terminal real.
4. **Ligue com cordas:** passe o mouse na borda de um cartão, puxe de qualquer ponto e solte em outro. Soltar no vazio cria o próximo cartão já ligado; arrastar um anel muda a ponta de lugar. Só o que está ligado se enxerga:
   - agente ↔ agente: conversam com `palco ask`;
   - agente ↔ nota: o agente lê e escreve a nota;
   - agente ↔ portal ou dispositivo: o agente opera o navegador ou o aparelho.
   As etiquetas no topo de cada cartão mostram as conexões e levam até elas.
5. **Peça o trabalho** de três jeitos:
   - digitando no terminal do cartão;
   - pela **Conversa** do cartão (conversa formatada; o agente responde com `palco say`);
   - pelo **compositor** embaixo (`⌘J` ou `/`): escreva `@Claude peça ao @Codex para revisar…`; selecionar cartões também define os destinatários.
6. **Acompanhe:** o painel **Atividade** lista cada mensagem entre agentes, notas e você, e a corda pisca quando algo passa. O **Ombro** resume o que cada agente terminou.
7. **Quando um cartão ficar vermelho ("precisa de você"),** o agente parou num aviso que só você pode responder (confiar na pasta, atualizar, permitir uma ação). Responda no próprio terminal. Até lá o Palco não digita nada nele, para não escolher uma opção por você.

Dica: o botão de avião de uma nota envia o conteúdo dela aos agentes ligados.

## O que tem

- **Canvas infinito** com zoom, mapa, seleção múltipla, caneta, setas e retângulos. Organizar arruma tudo em equipe ou em grade, e desfazer (`⌘Z`) vale para cartões e cordas.
- **Terminais de agentes** (xterm.js sobre PTY real), um por card, com status ao vivo: iniciando, trabalhando ou esperando.
- **Conversa** em cada terminal: troca para uma conversa formatada; o agente responde com `palco say` e pode mandar imagens e arquivos.
- **Cordas** com peso e balanço, na cor dos dois agentes: agente com agente (conversam), agente com nota (lê e escreve), agente com portal (navega), nota com nota (corrente de contexto).
- **Notas** em Markdown, com cor, cadeado (só leitura para agentes) e fichários.
- **Portais**: um Chrome headless por card, transmitido ao vivo; você clica e digita nele, e o agente usa `palco portal snapshot/click/fill/...`. Modos iPhone e Android.
- **Bands**: equipes em que todos se alcançam; o card lista quem está trabalhando.
- **Roles** (instruções reutilizáveis, por workspace ou globais) e **presets** de agentes.
- **Andares**: cópias isoladas do projeto. Em repositório git viram `git worktree` num branch próprio; fora de git, um clone copy-on-write (APFS). `palco floor land` integra de volta.
- **Routines**: prompts, comandos ou lembretes agendados (`--every 30m`, `--at 09:00`, cron ou data única).
- **Partituras**: salve uma equipe (agentes, roles, notas e cordas) e coloque de novo com um clique.
- **Buscar e executar** (`⌘K`): cartões, texto das notas, comandos, andares e ajustes num lugar só.
- **Painel Cartão**: nome, cor, função, comando e pasta do que estiver selecionado, sem abrir janela.
- **Temas** claro e escuro, seguindo o sistema ou fixos.
- **Compositor** (`⌘J`): um prompt para vários terminais, com `@`menções e imagens coladas.
- **Atividade**: linha do tempo de tudo que passa entre agentes, notas e você, com as cordas pulsando no canvas.
- **"Precisa de você"**: o Palco reconhece avisos de confiança, atualização, permissão e sim/não, avisa você e não digita nada no agente até você responder.
- **Computer use**: agentes operam outros apps do Mac (`palco computer …`) pelo Palco Helper, só com a sua autorização por 15 min ou 1 h. O botão "Parar tudo" revoga todos.
- **Dispositivos**: celular ou emulador Android (adb) e Simulador iOS (Xcode) como cartões, com toque e digitação.
- **Ombro**: resumo local (Apple Intelligence, nada sai do Mac) de cada tarefa terminada, com sugestão do próximo passo.
- **Agentes em sandbox** (Codex): quando a rede está bloqueada, o `palco` usa uma caixa de correio em arquivo, sem configuração.
- **Importação do Maestri**: em Configurações, traz workspaces de `~/.maestri` (terminais, notas e cordas) sem alterar a origem.

## Orquestrador, níveis e crítico

O agente **Orquestrador** (um Claude com coroa) enxerga todos os agentes do andar sem precisar de corda e distribui o trabalho por dificuldade. Em Configurações você escolhe quem atende cada nível:

| Nível | Para quê | Padrão |
|---|---|---|
| Fácil | trabalho mecânico | Claude leve |
| Normal | função nova, correção comum | Claude padrão |
| Difícil | arquitetura, segurança, migração | Claude forte |
| Crítica | revisar antes de dizer que está pronto | Muse |

```bash
palco tiers                                        # quem atende cada nível
palco delegate --level hard "desenhe a migração"   # chama ou reaproveita o agente do nível
palco review "o diff atual"                        # manda para o crítico
```

O **Muse** (CLI da Meta) já entra com a função Crítico: procura defeito, cobra prova e não elogia. Precisa do comando `muse` instalado e de `muse login`.

Um cartão Shell nunca entra nessa regra: para um agente alcançar um terminal do sistema, você liga a corda.

## Memória

Orquestrador, Claude leve, padrão e forte abrem com `--strict-mcp-config`, sem os servidores MCP do seu Claude. Com uma dúzia deles instalados, um cartão cai de cerca de 1,5 GB para 0,15 GB. Para ter todas as ferramentas, use o preset Claude Code ou tire a opção do comando no painel do cartão. O navegador embutido só transmite enquanto aparece na tela e fecha depois de 5 minutos sem uso.

## NVIDIA no Shell

Embaixo de cada cartão Shell dá para pedir em português ("ache os arquivos maiores que 1 GB"). Um modelo grátis da NVIDIA propõe **um** comando, com explicação e nível de risco. Você edita, aprova ou recusa. Nada roda sem a sua aprovação, e comando arriscado só passa pelo botão, nunca pelo Enter.

**Duelo:** antes de você decidir, um segundo modelo da NVIDIA tenta achar o que pode dar errado no comando. Ele recebe o pedido, a pasta e o comando, só pode aumentar o risco mostrado e nunca aprova nada. Se ele não responder, vale a checagem local.

Crie a chave em [build.nvidia.com](https://build.nvidia.com) e cole em Configurações. Ela fica em `~/.palco/nvidia.key` (arquivo `0600`).

**O que sai do seu Mac:** o seu pedido e a pasta atual. Com "seguir até terminar" ligado (vem desligado), vão também as últimas linhas do terminal depois de cada comando aprovado. O Palco tira do texto o que parece senha ou chave, mas isso é uma rede, não uma garantia: não use com dado sigiloso na tela.

## Atalhos

| Tecla | O que faz |
|---|---|
| `⌘K` | buscar e executar |
| `⌘J` ou `/` | escrever para os agentes |
| `⌘Z` / `⇧⌘Z` | desfazer / refazer |
| `⇧⌘A` | ir até quem precisa de você |
| `T` `N` `P` | novo agente, nota, navegador |
| `G` `F` `0` `M` | organizar, encher a tela com o cartão, ver tudo, mapa |
| `V` `D` `A` `R` | selecionar, caneta, seta, retângulo |
| `⌥⌘L` / `⌥⌘B` | ligar / agrupar os selecionados |
| `⌘1` a `⌘9`, `⌘,` | trocar de workspace, configurações |

Rolar move o canvas; pinça ou `⌘` com rolagem dá zoom. As teclas soltas só valem fora de campos e terminais.

## Agentes conversando

Dentro de qualquer terminal do Palco:

```bash
palco list                                   # quem está ligado a você
palco ask "Revisor" "revise o diff atual"     # espera a resposta
palco ask --batch '{"A":"testes","B":"docs"}'  # em paralelo
palco recruit "Coruja" --preset "Codex" --role "Revisor"
palco note create "## Plano" --name "Plano"
palco portal create "App" "localhost:3000" && palco portal snapshot "App"
palco floor create "Experimento" --branch feat/ideia
palco routine create "Pulso" --every 1h --prompt --command "rode os testes e resuma" --target "Revisor"
```

`palco help` lista tudo. A skill instalada ensina o Claude Code e o Codex a usar esses comandos.

## Segurança

O serviço escuta só em `127.0.0.1`. Toda chamada exige o token de `~/.palco/config.json` (arquivo `0600`), e o servidor recusa `Host` e `Origin` que não sejam locais, o que bloqueia páginas abertas no seu navegador e ataques de DNS rebinding. Mesmo assim, quem tem o token roda comandos como você: não compartilhe a URL com `#token=`.

Na primeira vez que um terminal do Palco abrir uma pasta em `~/Documents` ou `~/Desktop`, o macOS pode pedir permissão para o `node`. Aceite uma vez.

## Desenvolvimento

```bash
npm install
npm run build        # servidor + interface
npm test             # testes de integração (PTY real, git, Chrome headless)
npm run typecheck
npm run dev:server   # servidor com reload (porta 4747)
npm run dev:web      # Vite em 5747 com proxy para o servidor
```

Para mexer sem tocar nos seus workspaces, suba um servidor à parte: `PALCO_HOME=/tmp/palco PALCO_PORT=4760 npm run dev:server` e `PALCO_DEV_PORT=4760 npm run dev:web`.

Estrutura: `server/` (HTTP, WebSocket, sessões PTY, protocolo dos agentes, andares, routines, portais), `cli/` (comando `palco`), `web/` (React + React Flow + xterm.js), `skills/` (skill dos agentes), `scripts/install.sh`.

## Licença

MIT. O Palco é uma implementação independente inspirada em ferramentas de canvas para agentes; não contém código nem recursos de outros produtos.

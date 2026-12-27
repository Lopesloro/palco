# Palco 2.0: plano

Comparação feita com o Maestri 0.66.10 aberto, olhando só o comportamento (menus, preferências, textos da interface). Nenhum código ou recurso dele entra aqui.

## Como o pedido foi lido

| Pedido | Leitura |
|---|---|
| "puxar onde eu quiser" | A corda sai de qualquer ponto dos quatro lados e fica presa onde foi solta |
| "não ter que ficar abrindo e fechando" | Menos janelas: barra fixa, painel do cartão ao lado, corda solta no vazio já cria o próximo cartão |
| "3D nas cordas" | Corda trançada com volume, sombra e balanço |
| "API da NVIDIA no shell, só para aprovar" | Você escreve o que quer no cartão Shell, o modelo propõe o comando e você aprova, edita ou recusa |
| "Muse sempre muito crítico" | Preset do Muse com role fixa de revisor exigente |
| "Claude como orquestrador" | Um Claude que enxerga o andar inteiro e manda cada tarefa para o modelo certo pela dificuldade |

## O que o Palco 0.2 tinha de errado

- Cada cartão tinha duas portas, e toda corda saía da direita e entrava pela esquerda, qualquer que fosse o ponto escolhido.
- Cada mudança no servidor redesenhava todos os cartões, porque nenhum objeto era reaproveitado.
- "Maestro" era só uma estrela ao lado do nome.
- O tema claro existia na configuração, mas não na tela.
- Configurar, renomear e criar abriam janelas por cima do canvas.

## Etapas

1. **Cordas.** Âncoras por lado e posição, anel de puxar em volta do cartão, soltar em qualquer parte do outro cartão, mover a ponta de uma corda, soltar no vazio para criar e ligar.
2. **Fluidez.** Reaproveitar cartões que não mudaram, física das cordas fora do React, medir antes e depois.
3. **Visual.** Ícones em SVG, paleta nova com vários acentos, temas claro e escuro, fonte embutida.
4. **Comandos.** Paleta ⌘K, desfazer e refazer, organizar, alinhar, foco em um cartão, pular para quem precisa de você.
5. **NVIDIA no Shell** com aprovação obrigatória.
6. **Muse crítico e Claude orquestrador** com tabela de dificuldade editável.
7. **Provas.** Testes, navegador de verdade, agentes de verdade.

## Fora desta versão

Contas múltiplas por agente, SSH, Docker, app de celular e pull request pelo canvas: o Maestri tem, o Palco ainda não.

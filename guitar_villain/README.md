# 🎸 Guitar Villain

Jogo de ritmo no navegador, no estilo Guitar Hero, com **multiplayer online para 2 a 8 pessoas**.
As notas descem pela pista e você aperta a tecla da cor certa no tempo da música. Se errar, a sua guitarra some da mixagem e a plateia vaia.

As músicas da casa são originais e **sintetizadas ao vivo no navegador** (Web Audio). Cada uma nasce de uma *seed*, então todo mundo na sala ouve e vê exatamente a mesma coisa sem baixar nada.

O admin também pode **enviar músicas de verdade**: um MP3 ou as faixas separadas por instrumento (do Moises, por exemplo). O jogo escuta cada faixa, descobre o andamento e as notas e monta uma pista para cada instrumento. Na sala, cada jogador escolhe a pista **Geral** (a música inteira) ou um instrumento: guitarra, baixo, teclado ou bateria (veja [Músicas enviadas](#músicas-enviadas-admin)).

## Rodando

Requer Node.js 18 ou mais novo.

```bash
npm install
npm start
```

Abra http://localhost:3000. A porta muda com a variável `PORT` (ex.: `PORT=8080 npm start`).

Para enviar músicas você precisa da senha de admin. O terminal mostra qual é quando o servidor liga; para fixar uma senha, crie o arquivo `senha-admin.txt` na pasta do projeto (veja [Senha de admin](#senha-de-admin)).

### Jogando com amigos

| Onde estão os amigos | Como fazer |
| --- | --- |
| Na mesma rede (Wi-Fi de casa) | Rode `npm start`: o terminal mostra o endereço da rede local (ex.: `http://192.168.0.12:3000`). Mande esse link, ou use **Copiar convite** na sala, que já sai com esse endereço. Se o macOS perguntar se o `node` pode aceitar conexões, clique em **Permitir**. |
| Em qualquer lugar, rapidinho | Abra um túnel para a porta 3000, ex.: `npx cloudflared tunnel --url http://localhost:3000` e mande o link `https://…trycloudflare.com`. |
| Em qualquer lugar, fixo | Publique num serviço que aceite WebSocket: **Render**, **Railway** ou **Fly.io**. Comando de build `npm install`, comando de start `npm start`. Há um `render.yaml` pronto para o Render. |

> A Vercel (serverless) não mantém conexões WebSocket abertas, então não serve para o servidor do jogo.

Depois é só: **Criar sala online** → **Copiar convite** → os amigos abrem o link, escolhem nome e dificuldade e clicam em **Estou pronto!** → o líder clica em **Começar!**

## Como jogar

- **Teclas:** `A S D F G` (verde, vermelho, amarelo, azul, laranja). Dá para trocar nas configurações (presets `D F J K L`, `F1–F5`, `1–5`).
- **Notas longas:** segure até o rastro acabar.
- **Combo:** a cada 10 acertos seguidos o multiplicador sobe, até x4. Errar, ou apertar sem nota, zera o combo.
- **Poder Vilão:** as notas brancas com brilho roxo formam frases. Acerte a frase inteira e ganhe 25% de poder. Com 50% ou mais, aperte `Espaço` para dobrar os pontos (até x8).
- **Plateia:** o medidor cai quando você erra. No treino, se zerar, você é vaiado para fora do palco. Isso pode ser desligado nas configurações.
- **Celular/tablet:** toque nas cores na parte de baixo da pista. O botão ⚡ ativa o Poder Vilão.

### Dificuldades

| | Cores | O que muda |
| --- | --- | --- |
| Fácil | 3 | só tempos fortes |
| Médio | 4 | colcheias espaçadas |
| Difícil | 5 | quase tudo, alguns acordes |
| Expert | 5 | todas as notas e acordes |

Na mesma sala cada um escolhe a própria dificuldade.

### Modo Batalha

O líder da sala pode ligar o **Modo Batalha**. Nele, ativar o Poder Vilão também lança um ataque em quem está na liderança:

- 🌫️ **Névoa:** as notas somem perto da linha de acerto
- 💥 **Tremor:** a pista treme
- ⚡ **Turbo:** as notas descem mais rápido
- 🪞 **Espelho:** as cores trocam de lado

Quem deixa a plateia zerar é **eliminado** e fica assistindo. No ranking, quem sobreviveu vem primeiro.

## Músicas

| Música | Banda (fictícia) | Estilo | BPM |
| --- | --- | --- | --- |
| Estrada de Neon | Turbo 1987 | Synthwave | 100 |
| Riff do Vilão | Os Malfeitores | Rock | 126 |
| Baião Elétrico | Trio Sertão Fuzz | Baião | 118 |
| Fúria no Asfalto | Cruz Credo | Punk | 172 |
| Sinfonia do Caos | Legião Sombria | Metal | 148 |

O botão **🎲 Gerar música aleatória** cria uma música nova a partir de qualquer número (seed). Com a mesma seed, a música sai igual em qualquer computador.

## Músicas enviadas (admin)

### Senha de admin

Só o admin envia, renomeia e apaga músicas. A senha vem, nesta ordem, de:

1. a variável `ADMIN_SENHA` (ex.: `ADMIN_SENHA=minhasenha npm start`, ou nas variáveis de ambiente do Render);
2. o arquivo `senha-admin.txt` na pasta do projeto, com a senha na primeira linha (fica fora do git);
3. se não houver nenhum dos dois, uma senha sorteada que aparece no terminal quando o servidor liga e muda a cada vez.

No jogo, clique em **Admin** na tela inicial e digite a senha. O navegador guarda o acesso (só um código derivado da senha, não a senha). Trocar a senha desconecta o admin. Depois de 8 senhas erradas, o servidor espera 10 minutos.

No painel do admin dá para renomear e apagar as músicas enviadas.

### Enviando

Na sala ou no treino, o admin clica em **🎵 Enviar música** e escolhe:

- **um MP3 só** (a música inteira): vira uma pista de guitarra, tirada do mix;
- **as faixas separadas** (selecione todas de uma vez): o jogo reconhece o instrumento pelo nome do arquivo (`drums`, `bass`, `guitar`, `piano`/`keys`, `vocals`…), olhando só a parte do nome que muda entre as faixas, e você confere. Guitarra, baixo, teclado e bateria viram instrumentos que os jogadores podem escolher. Voz e "outros" só tocam junto. Além deles, o jogo monta a pista **Geral** (veja abaixo).

**Moises:** exporte as faixas em **MP3** (M4A também funciona; WAV fica grande demais). No plano grátis ele separa voz, bateria e baixo; guitarra e teclado precisam de um plano pago. Exporte todas as faixas da mesma música, inteiras, para ficarem alinhadas.

Antes de salvar, a janela mostra quantas notas cada instrumento terá em cada dificuldade. Dá para desmarcar um instrumento: faixas quase vazias, como um "teclado" que o Moises devolve com vazamento, já vêm desmarcadas. Também dá para **ouvir com o metrônomo**: se os cliques estiverem na metade ou no dobro da batida, escolha o outro BPM. Se você enviar de novo o mesmo áudio, as notas e o nome são atualizados.

### A pista Geral

Muitas vezes um instrumento só toca em parte da música: a guitarra entra no refrão, o teclado só aparece na ponte. Quem escolhe esse instrumento fica um tempão sem nota. A pista **Geral** cobre a música inteira: a cada 2 compassos ela segue, entre a guitarra, o teclado e o baixo, **o que estiver mais alto** naquele trecho (entre os que estão tocando notas). Se a guitarra está de fundo e entra um solo de teclado mais forte, a pista vai para o teclado e volta para a guitarra quando o solo acaba. Nos trechos sem nenhum deles (só voz e bateria, por exemplo), ela usa as notas tiradas da música inteira.

O volume é medido entre 250 Hz e 5 kHz, que é o que o ouvido percebe como "mais alto"; assim o grave do baixo não ganha sempre. Para não ficar pulando de instrumento a cada 2 compassos, a pista só troca quando o outro estiver uns 2 dB mais alto. A voz não entra nessa disputa.

É a pista que vem escolhida para quem ainda não escolheu outra. Se você errar, some a faixa do instrumento que a pista está seguindo naquele trecho. Nos trechos tirados da música inteira, ela fica abafada.

### Jogando

- Quando a música escolhida tem mais de uma pista, aparece **Seu instrumento** na sala, só com as que ela tem (Geral primeiro). Cada jogador escolhe a sua; dois podem escolher a mesma para disputar. O jogo lembra a sua preferência.
- Todas as faixas tocam juntas. **Se você errar, some só o seu instrumento.** Num MP3 único não existe a faixa separada, então a música inteira fica abafada até você acertar de novo.
- **Bateria:** cada cor é uma peça, do grave ao agudo: verde bumbo, vermelho caixa, amarelo chimbal, azul tons, laranja pratos. Com menos cores, as peças parecidas dividem a mesma (no Médio, chimbal e pratos ficam no amarelo; no Fácil, os tons vão para a caixa).
- Quem entra numa sala baixa as faixas da música escolhida, e só consegue clicar em **Estou pronto!** depois que elas chegam.
- Os recordes são guardados por instrumento.

### Como a análise funciona

Tudo roda no navegador do admin, em JavaScript puro e sem bibliotecas (`public/js/analyze-core.js`, num Web Worker). Uma música de 2 minutos com 4 faixas leva uns 6 segundos.

1. **Batidas:** a soma das faixas dá a curva de ataques (fluxo espectral). A autocorrelação dessa curva dá o BPM, e um rastreador por programação dinâmica (o mesmo método do librosa) acha cada batida. Todas as faixas usam essa mesma grade.
2. **Guitarra, baixo e teclado:** cada faixa acha os próprios ataques. Para cada um, soma os harmônicos de cada nota possível (na faixa de alturas daquele instrumento) e escolhe a mais forte; subiu o tom, a nota anda para a direita. A nota vira nota longa enquanto essa altura continua soando. Vibrato e eco no meio de uma nota longa não viram notas novas.
3. **Bateria:** graves, médios e agudos acham os próprios ataques (assim o chimbal baixinho não some atrás do bumbo), e o "desenho" do som logo depois de cada um diz qual peça tocou.
4. **Grade:** os ataques são encaixados nas semicolcheias e passam pelo mesmo `chart.js` das músicas da casa, que monta as quatro dificuldades.
5. **Geral:** junta as notas já prontas dos instrumentos, de 2 em 2 compassos, escolhendo pelo volume de cada faixa como explicado acima. Contar notas não serve para escolher: um arpejo de teclado tem bem mais notas que a melodia da guitarra.

Nos testes com faixas separadas, o BPM e as batidas saíram exatos e 96 a 100% das notas da guitarra e do baixo foram achadas, com a altura certa em 93 a 100% delas. Na música inteira (MP3 único), a altura acerta bem menos (30 a 65%), porque a bateria e os outros instrumentos atrapalham. Por isso vale a pena enviar as faixas separadas.

### Limites e onde ficam os arquivos

- De 10 segundos a 15 minutos; até 30 MB por faixa e 150 MB por música.
- Os arquivos ficam na pasta `uploads/` (fora do git). Para guardar em outro lugar, use a variável `UPLOAD_DIR`.
- No plano grátis do Render o disco é apagado a cada novo deploy ou reinício, e as músicas enviadas somem junto. Para mantê-las, adicione um disco persistente e aponte `UPLOAD_DIR` para ele.
- Cada jogador baixa todas as faixas da música (uns 2 a 4 MB por faixa em MP3).

## Sincronia e atraso

- O servidor marca o horário de início e cada navegador mede a diferença do próprio relógio (estilo NTP), então a música começa junto para todos.
- O jogo desconta a latência de saída de áudio informada pelo navegador.
- Se mesmo assim as notas parecerem adiantadas ou atrasadas (fones Bluetooth, TVs), use **Configurações → Calibrar automaticamente**.

## Estrutura

```
server.js            servidor HTTP + WebSocket (salas, início sincronizado, placar ao vivo, ataques, resultado),
                     admin (senha) e músicas enviadas (/api/songs, /api/admin/…, /uploads/…)
uploads/             faixas enviadas e as notas de cada instrumento (criada sozinha, fora do git)
senha-admin.txt      opcional: a senha do admin (fora do git)
public/
  index.html         telas: início, sala, jogo, resultado, configurações, ajuda
  css/style.css
  js/main.js         fluxo das telas e da sala online
  js/net.js          WebSocket + sincronização de relógio
  js/music.js        compositor: gera bateria, baixo, base e a melodia da guitarra a partir da seed
  js/analyze-core.js análise de MP3: ataques, BPM, batidas, altura e duração das notas (JS puro)
  js/analyze-worker.js  roda a análise num Web Worker, sem travar a tela
  js/library.js      músicas enviadas: admin, análise, envio ao servidor, download e decodificação
  js/chart.js        transforma as notas em pistas jogáveis por dificuldade e instrumento (inclusive bateria)
  js/audio.js        sintetizador (Web Audio), agendador da música e reprodução dos MP3
  js/game.js         partida: entrada, julgamento, pontuação, Poder Vilão, ataques e HUD
  js/highway.js      desenho da pista em perspectiva (sua e dos rivais)
  js/settings.js     configurações e recordes salvos no navegador
```

Para testar sem tocar, abra com `?autoplay=0.9` na URL: o jogo acerta cerca de 90% das notas sozinho.

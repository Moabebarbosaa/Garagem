<p align="center"><img src="public/img/logo.svg" alt="Band Hero" width="420"></p>

# 🎸 Band Hero

Jogo de ritmo no navegador, no estilo Guitar Hero, com **multiplayer online para 2 a 8 pessoas**.
As notas descem pela pista e você aperta a tecla da cor certa no tempo da música. Se errar, a sua guitarra some da mixagem e a plateia vaia.

O menu principal segue o Guitar Hero 3:

| Modo | O que é |
| --- | --- |
| **Modo Carreira** | Uma carreira por gênero musical: escolha o gênero, depois o instrumento (ou a Geral). Etapas em sequência, cada uma num palco, com bis. Montada pelo admin (veja [Modo Carreira](#modo-carreira)). |
| **Treino** | Qualquer música, sozinho, com recordes salvos no navegador. |
| **Multiplayer** | **Battle Royale** (todos contra todos, de 2 a 8) ou **Banda contra banda** (2x2, 3x3 ou 4x4; veja [Banda contra banda](#banda-contra-banda)). Todas as salas têm nome e aparecem na lista do Multiplayer: na **aberta** qualquer um entra; na **fechada** só entra quem tem o código. |
| **Configurações** | Nome, cor, teclas, velocidade, volume e atraso do áudio. |

O menu funciona com o mouse, o toque ou o teclado (↑ ↓, Enter e Esc). O admin cuida das músicas e da carreira num painel próprio, em `/admin`.

O jogo não vem com músicas próprias: todas são **enviadas pelo admin**, e enquanto ele não enviar a primeira a lista fica vazia. Dá para enviar um MP3 ou as faixas separadas por instrumento (do Moises, por exemplo). O jogo escuta cada faixa, descobre o andamento e as notas e monta uma pista para cada instrumento. Na sala, cada jogador escolhe a pista **Geral** (a música inteira) ou um instrumento: guitarra, baixo, teclado ou bateria (veja [Músicas enviadas](#músicas-enviadas-admin)).

## Rodando

Requer Node.js 18 ou mais novo.

```bash
npm install
npm start
```

No Mac dá para ligar o servidor com dois cliques em `Iniciar Band Hero.command`.

Abra http://localhost:3000. A porta muda com a variável `PORT` (ex.: `PORT=8080 npm start`).

O painel do admin fica em http://localhost:3000/admin. Para entrar você precisa da senha de admin: o terminal mostra qual é quando o servidor liga; para fixar uma senha, crie o arquivo `senha-admin.txt` na pasta do projeto (veja [Senha de admin](#senha-de-admin)).

### Jogando com amigos

| Onde estão os amigos | Como fazer |
| --- | --- |
| Na mesma rede (Wi-Fi de casa) | Rode `npm start`: o terminal mostra o endereço da rede local (ex.: `http://192.168.0.12:3000`). Mande esse link, ou use **Copiar convite** na sala, que já sai com esse endereço. Se o macOS perguntar se o `node` pode aceitar conexões, clique em **Permitir**. |
| Em qualquer lugar, rapidinho | Abra um túnel para a porta 3000, ex.: `npx cloudflared tunnel --url http://localhost:3000` e mande o link `https://…trycloudflare.com`. |
| Em qualquer lugar, fixo | Publique num serviço que aceite WebSocket: **Render**, **Railway** ou **Fly.io**. Comando de build `npm install`, comando de start `npm start`. Há um `render.yaml` pronto para o Render. |

> A Vercel (serverless) não mantém conexões WebSocket abertas, então não serve para o servidor do jogo.

Depois é só: **Multiplayer** → **+ Criar sala** → no passo a passo escolha o modo (**Battle Royale** ou **Banda contra banda**), o formato da banda, se a sala é **aberta** ou **fechada** e o nome → **Copiar convite**. Os amigos acham a sala na lista e clicam em **Entrar** (na fechada, digitam o código). No Battle Royale, o líder escolhe a música, o instrumento e a dificuldade (os mesmos para todos), os outros clicam em **Estou pronto!** e o líder clica em **Começar!**. Na banda contra banda, o líder escolhe a dificuldade e a partida começa sozinha quando todos estão prontos (veja abaixo).

## Como jogar

- **Teclas:** `A S D F G` (verde, vermelho, amarelo, azul, laranja). Dá para trocar nas configurações (presets `D F J K L`, `F1–F5`, `1–5`).
- **Notas longas:** segure até o rastro acabar.
- **Combo:** a cada 10 acertos seguidos o multiplicador sobe, até x4. Errar, ou apertar sem nota, zera o combo.
- **Poder Vilão:** as notas brancas com brilho roxo formam frases. Acerte a frase inteira e ganhe 25% de poder. Com 50% ou mais, aperte `Espaço` para dobrar os pontos (até x8).
- **Plateia:** o medidor cai quando você erra. No treino, se zerar, você é vaiado para fora do palco. Isso pode ser desligado nas configurações.
- **Celular/tablet:** toque nas cores na parte de baixo da pista. O botão ⚡ ativa o Poder Vilão. Durante a partida o navegador não seleciona texto nem abre menu quando você segura o dedo numa nota longa. No iPhone e no iPad a música toca mesmo com o aparelho no modo silencioso, como num app de música (isso pausa a música de outros apps enquanto o jogo toca).
- **Gráficos:** em **Configurações → Gráficos**, *Alto* (o padrão) desenha a pista e o show em 3D de verdade, com brilho (bloom), luzes e reflexos; *Leve* usa o desenho 2D, mais rápido em aparelhos fracos. Se o aparelho não tiver WebGL 2, o jogo usa o Leve sozinho, e se o 3D ficar lento ele baixa a resolução aos poucos.
- **O show:** atrás da pista tem um palco com a banda inteira (vocal, guitarra, baixo, teclado e bateria) tocando no ritmo da música e a plateia lotando a pista, do palco até a frente da tela. O músico do instrumento que você escolheu fica sob um canhão de luz e para de tocar quando você erra (na pista Geral, é o do trecho atual). A plateia pula mais quando o medidor está alto, e o Poder Vilão solta faíscas no palco. No modo Leve a banda aparece em silhueta.
- **Tela cheia:** botão no canto do menu principal, botão na pausa e opção em **Configurações → Tela cheia**, que também pode entrar em tela cheia sozinha ao começar cada partida. O Esc sai da tela cheia; no Treino e na Carreira a música pausa junto. No iPhone o navegador não deixa uma página ocupar a tela toda: adicione o jogo à Tela de Início (Compartilhar → Adicionar à Tela de Início) e ele abre em tela cheia, com o ícone do jogo.
- **Quem está online:** o menu principal e a tela do Multiplayer mostram quantas pessoas estão com o jogo aberto agora. Duas abas no mesmo aparelho contam como uma pessoa. Uma aba escondida há mais de 1 minuto deixa de contar (a não ser que esteja numa sala). `/api/online` também informa quantas estão no meio de uma música.

### Dificuldades

| | Cores | O que muda |
| --- | --- | --- |
| Fácil | 3 | só tempos fortes |
| Médio | 4 | colcheias espaçadas |
| Difícil | 5 | quase tudo, alguns acordes |
| Expert | 5 | todas as notas e acordes |

No multiplayer, o líder da sala escolhe a dificuldade de todo mundo.

## Modo Carreira

Ao abrir a carreira, o jogador escolhe primeiro o **gênero** (cada gênero é uma carreira própria, com as suas etapas) e depois o **instrumento** com que vai tocar a carreira inteira: Geral (a banda toda), guitarra, baixo, teclado ou bateria. Só aparecem os instrumentos que alguma música daquele gênero tem; músicas sem o instrumento escolhido ficam de fora. O Esc volta um passo (etapas → instrumento → gênero → menu).

Como no Guitar Hero 3, cada carreira é uma sequência de **etapas**. Cada etapa tem um nome, um local (o palco do show), algumas músicas e, se o admin quiser, um **bis**:

1. No começo só a primeira etapa está liberada.
2. Passe nas músicas da etapa (o admin define quantas: todas, ou por exemplo 3 de 4) e a plateia pede **bis**: ele aparece na lista, e a tela de resultado já oferece o botão **Tocar o bis**.
3. Passe no bis e a etapa está concluída: a próxima é liberada. Etapa sem bis é concluída direto, ao passar nas músicas exigidas.

**Passar** numa música é terminá-la sem ser vaiado (na carreira a plateia sempre pode te expulsar, mesmo com "Sem falha" ligado). O admin pode exigir também um mínimo de estrelas. As estrelas vêm do quanto você acerta: 5 com 98% ou mais, 4 com 90%, 3 com 75%, 2 com 55%.

O progresso fica guardado **no navegador de cada jogador, separado por instrumento e por dificuldade**: dá para zerar o Rock na guitarra no Fácil e começar de novo na bateria ou no Expert. A tela da carreira mostra, em cada dificuldade, quantas etapas você já concluiu e quantas estrelas juntou. (O progresso de antes dos gêneros passou para o instrumento que o jogador usava, a Geral se nunca escolheu.)

### Montando a carreira (admin)

O **gênero** de cada música é definido ao enviar (campo Gênero, com sugestões) ou depois, na aba **Músicas** (campo Gênero de cada música + Salvar). "rock" e "Rock" contam como o mesmo gênero.

No painel do admin, aba **Modo Carreira**, escolha em **Gênero que você está montando** qual carreira editar (só as músicas daquele gênero aparecem para adicionar). Para cada gênero:

- **Montar automaticamente:** ordena as músicas do gênero da mais fácil para a mais difícil (pelas estrelas da pista Geral) e divide em etapas de até 4 músicas + a mais difícil do grupo como bis, com nomes e palcos prontos ("Começando na garagem", "Bar da Esquina"…). Para liberar o bis, basta passar em 3 das 4.
- Ou monte do seu jeito: **+ Nova etapa**, nome e local, **Adicionar música**, bis, e quantas músicas é preciso passar. As setas mudam a ordem das etapas e das músicas.
- **Para uma música contar:** basta terminar sem ser vaiado, ou exigir de 2 a 5 estrelas.
- Clique em **Salvar carreira**. Os jogadores veem as etapas novas na próxima vez que abrirem a carreira, e quem já tinha progresso continua de onde parou (o progresso é guardado por etapa).

Apagar uma música também a tira da carreira. A configuração fica em `uploads/career.json` (formato 2, com `genres`; uma carreira do formato antigo vira o grupo **Variadas**, das músicas sem gênero, e continua funcionando).

## Banda contra banda

No **Multiplayer**, escolha o formato (**2x2**, **3x3** ou **4x4**) e clique em **Criar sala de bandas**. Quem entra cai na banda com menos gente; dá para trocar com **Entrar nesta banda**, e o líder pode mudar o formato na sala.

- Na sala ninguém escolhe música nem instrumento (a dificuldade é o líder que escolhe, para todos): cada um escolhe a banda e clica em **Estou pronto!** (o líder também). Quando as duas bandas têm **o mesmo número de pessoas** (pelo menos uma cada) e todo mundo está pronto, começa a **preparação da partida**. Numa sala 3x3 com só 4 pessoas, dá para jogar 2 contra 2.
- **1. Votação da música** (25 s): cada um vota numa música. A mais votada vence. **Se der empate, uma roleta sorteia** entre as empatadas, na tela de todo mundo (se ninguém votar, todas entram na roleta).
- **2. Instrumentos das bandas** (20 s, só quando a música tem mais instrumentos do que gente na banda, como no 2x2 e no 3x3): cada um marca os instrumentos que quer e confirma. Os votos das duas bandas contam juntos e os mais marcados ficam; empate na última vaga é sorteado. **As duas bandas tocam os mesmos instrumentos**, para a disputa ser justa. No 4x4 elas tocam todos e esse passo é pulado.
- **3. Seu instrumento** (20 s): cada um pega um dos instrumentos da banda. **Quem clicar primeiro fica com ele** (dá para trocar por um livre). Quem não escolher a tempo recebe um dos que sobraram.
- **A Geral não existe na banda contra banda**: cada um toca um instrumento de verdade. Se a música tiver menos instrumentos do que gente na banda, aí pode repetir.
- Depois disso o jogo espera todo mundo terminar de baixar a música (até 45 s) e a partida começa. Se alguém da preparação sair da sala, ela é cancelada e todo mundo precisa dar pronto de novo.
- **Vence a banda que somar mais pontos.** Na tela aparecem um cabo de guerra com o placar das duas bandas, as mini-pistas dos colegas à esquerda e as dos rivais à direita.
- Quando um colega erra, **o instrumento dele some do som da banda** (e volta quando ele acerta), como num show de verdade.

Os pontos dependem do instrumento e da dificuldade: a bateria e o Expert têm mais notas, então fazem mais pontos. Para uma disputa equilibrada, combinem instrumentos e dificuldades parecidos nas duas bandas.

## Músicas enviadas (admin)

### Senha de admin

Só o admin envia, renomeia e apaga músicas. A senha vem, nesta ordem, de:

1. a variável `ADMIN_SENHA` (ex.: `ADMIN_SENHA=minhasenha npm start`, ou nas variáveis de ambiente do Render);
2. o arquivo `senha-admin.txt` na pasta do projeto, com a senha na primeira linha (fica fora do git);
3. se não houver nenhum dos dois, uma senha sorteada que aparece no terminal quando o servidor liga e muda a cada vez.

Abra `/admin` no endereço do jogo (ex.: `http://localhost:3000/admin`) e digite a senha. O navegador guarda o acesso (só um código derivado da senha, não a senha). Trocar a senha desconecta o admin. Depois de 8 senhas erradas, o servidor espera 10 minutos.

No painel do admin, a aba **Músicas** envia, renomeia, apaga e toca uma prévia das músicas, e mostra em que etapa da carreira cada uma está. A aba **Modo Carreira** monta a carreira (veja [Montando a carreira](#montando-a-carreira-admin)).

### Enviando

No painel do admin, aba **Músicas**, clique em **+ Enviar música** e escolha:

- **um MP3 só** (a música inteira): vira uma pista de guitarra, tirada do mix;
- **as faixas separadas** (selecione todas de uma vez): o jogo reconhece o instrumento pelo nome do arquivo (`drums`, `bass`, `guitar`, `piano`/`keys`, `vocals`…), olhando só a parte do nome que muda entre as faixas, e você confere. Guitarra, baixo, teclado e bateria viram instrumentos que os jogadores podem escolher. Voz e "outros" só tocam junto. Além deles, o jogo monta a pista **Geral** (veja abaixo).

**Moises:** exporte as faixas em **MP3** (M4A também funciona; WAV fica grande demais). No plano grátis ele separa voz, bateria e baixo; guitarra e teclado precisam de um plano pago. Exporte todas as faixas da mesma música, inteiras, para ficarem alinhadas.

Antes de salvar, a janela mostra quantas notas cada instrumento terá em cada dificuldade. Dá para desmarcar um instrumento: faixas quase vazias, como um "teclado" que o Moises devolve com vazamento, já vêm desmarcadas. Também dá para **ouvir com o metrônomo**: se os cliques estiverem na metade ou no dobro da batida, escolha o outro BPM. Se você enviar de novo o mesmo áudio, as notas e o nome são atualizados.

### A pista Geral

Muitas vezes um instrumento só toca em parte da música: a guitarra entra no refrão, o teclado só aparece na ponte. Quem escolhe esse instrumento fica um tempão sem nota. A pista **Geral** cobre a música inteira: a cada 2 compassos ela segue, entre a guitarra, o teclado e o baixo, **o que estiver mais alto** naquele trecho (entre os que estão tocando notas). Se a guitarra está de fundo e entra um solo de teclado mais forte, a pista vai para o teclado e volta para a guitarra quando o solo acaba. Nos trechos sem nenhum deles (só voz e bateria, por exemplo), ela usa as notas tiradas da música inteira.

O volume é medido entre 250 Hz e 5 kHz, que é o que o ouvido percebe como "mais alto"; assim o grave do baixo não ganha sempre. Para não ficar pulando de instrumento a cada 2 compassos, a pista só troca quando o outro estiver uns 2 dB mais alto. A voz não entra nessa disputa.

É a pista que vem escolhida para quem ainda não escolheu outra. Se você errar, some a faixa do instrumento que a pista está seguindo naquele trecho. Nos trechos tirados da música inteira, ela fica abafada.

### Jogando

- Quando a música escolhida tem mais de uma pista, aparece a escolha do instrumento na sala, só com as que ela tem (Geral primeiro). No Treino você escolhe; no Battle Royale **o líder escolhe um instrumento para todo mundo**. O jogo lembra a sua preferência.
- Todas as faixas tocam juntas, e **o seu instrumento fica bem mais alto** que os outros (uns 8,5 dB), para você se ouvir bem. Na pista Geral e num MP3 único o volume fica igual para tudo.
- **Se você errar, some só o seu instrumento.** Num MP3 único não existe a faixa separada, então a música inteira fica abafada até você acertar de novo.
- **Bateria:** cada cor é uma peça, do grave ao agudo: verde bumbo, vermelho caixa, amarelo chimbal, azul tons, laranja pratos. Com menos cores, as peças parecidas dividem a mesma (no Médio, chimbal e pratos ficam no amarelo; no Fácil, os tons vão para a caixa).
- Quem entra numa sala baixa as faixas da música escolhida, e só consegue clicar em **Estou pronto!** depois que elas chegam.
- Os recordes são guardados por instrumento.

### Como a análise funciona

Tudo roda no navegador do admin, em JavaScript puro e sem bibliotecas (`public/js/analyze-core.js`, num Web Worker). Uma música de 2 minutos com 4 faixas leva uns 6 segundos.

1. **Batidas:** a soma das faixas dá a curva de ataques (fluxo espectral). A autocorrelação dessa curva dá o BPM, e um rastreador por programação dinâmica (o mesmo método do librosa) acha cada batida. Todas as faixas usam essa mesma grade.
2. **Guitarra, baixo e teclado:** cada faixa acha os próprios ataques. Para cada um, soma os harmônicos de cada nota possível (na faixa de alturas daquele instrumento) e escolhe a mais forte; subiu o tom, a nota anda para a direita. A nota vira nota longa enquanto essa altura continua soando. Vibrato e eco no meio de uma nota longa não viram notas novas.
3. **Bateria:** graves, médios e agudos acham os próprios ataques (assim o chimbal baixinho não some atrás do bumbo), e o "desenho" do som logo depois de cada um diz qual peça tocou.
4. **Grade:** os ataques são encaixados nas semicolcheias e passam pelo `chart.js`, que monta as quatro dificuldades.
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
server.js            servidor HTTP + WebSocket (salas abertas/fechadas, individuais e de bandas, preparação da banda, início sincronizado, placar ao vivo,
                     resultado, quem está online), admin (senha), músicas enviadas (/api/songs,
                     /api/admin/…, /uploads/…), configuração da carreira (/api/career) e contagem (/api/online)
uploads/             faixas enviadas, as notas de cada instrumento e career.json (criada sozinha, fora do git)
senha-admin.txt      opcional: a senha do admin (fora do git)
public/
  index.html         telas: menu principal, carreira, multiplayer, sala, jogo, resultado, configurações, ajuda
  admin.html         painel do admin (/admin): músicas e Modo Carreira
  manifest.webmanifest  nome, ícones e tela cheia para quem instala o jogo (Tela de Início do celular)
  favicon.svg        ícone da aba (palheta com "BH")
  img/logo.svg       logo do Band Hero (texto em curvas, não depende de fonte); img/icon-*.png e apple-touch-icon.png são os ícones de app
  css/admin.css      estilos só do painel do admin
  css/style.css
  js/main.js         menu, carreira, treino, salas online (inclusive banda contra banda) e resultados
  js/career.js       Modo Carreira: carreira por gênero, etapas liberadas, bis, progresso por instrumento e dificuldade (no navegador)
  js/admin.js        painel do admin: envio e edição de músicas, editor da carreira
  js/net.js          WebSocket + sincronização de relógio (fica conectado desde que o jogo abre, para contar quem está online)
  js/music.js        acesso à música escolhida (todas vêm de library.js) e formatação de tempo
  js/analyze-core.js análise de MP3: ataques, BPM, batidas, altura e duração das notas (JS puro)
  js/analyze-worker.js  roda a análise num Web Worker, sem travar a tela
  js/library.js      músicas enviadas: admin, análise, envio ao servidor, download e decodificação
  js/chart.js        transforma as notas em pistas jogáveis por dificuldade e instrumento (inclusive bateria)
  js/audio.js        sintetizador (Web Audio), agendador da música e reprodução dos MP3
  js/game.js         partida: entrada, julgamento, pontuação, Poder Vilão e HUD
  js/highway.js      desenho da pista em perspectiva, em 2D (modo Leve e mini-pistas dos rivais)
  js/stage3d.js      pista e palco em 3D com Three.js e bloom (Gráficos: Alto); a câmera reproduz a vista 2D,
                     então o placar, as partículas e o toque continuam alinhados com a pista
  js/venue3d.js      o show no fundo do modo 3D: palco, banda (vocal, guitarra, baixo, teclado e bateria),
                     plateia lotando a pista, fumaça e faíscas no Poder Vilão
  vendor/three-0.187.0.min.js  só as partes do Three.js que o jogo usa, num arquivo (gerado de tools/three-vendor.js)
  js/settings.js     configurações e recordes salvos no navegador
tools/three-vendor.js  lista do que o jogo usa do Three.js; o comentário no topo diz como gerar o arquivo de public/vendor
```

O jogo se chamava Guitar Villain. As chaves salvas no navegador (`guitar-villain-settings`, `guitar-villain-best`, `guitar-villain-career`) e o nome do serviço em `render.yaml` continuam com o nome antigo, para ninguém perder configurações, recordes e progresso, e para o endereço publicado não mudar.

O servidor manda os arquivos de `public/vendor` comprimidos e com cache de um ano (a versão está no nome do arquivo).

Para testar sem tocar, abra com `?autoplay=0.9` na URL: o jogo acerta cerca de 90% das notas sozinho.

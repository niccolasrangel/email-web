<div align="center">

<img src="public/favicon.svg" width="88" alt="Ícone do Mail">

# Mail Web

**Um cliente de e-mail do iCloud para o navegador, inspirado no app Mail do macOS 26 (Tahoe).**

Barra lateral em vidro, botões em cápsulas Liquid Glass, categorias inteligentes, editor de texto rico,
envio programado e “desfazer envio”, tudo em uma única página que roda na sua máquina.

![Node.js](https://img.shields.io/badge/Node.js-18%2B-339933?logo=nodedotjs&logoColor=white)
![Express](https://img.shields.io/badge/Express-4-000000?logo=express&logoColor=white)
![IMAP](https://img.shields.io/badge/IMAP%20%2B%20SMTP-iCloud-0a7aff?logo=icloud&logoColor=white)
![Sem build](https://img.shields.io/badge/front--end-HTML%20%2B%20CSS%20%2B%20JS%20puro-f7821b)

<img src="docs/screenshots/light.png" alt="Mail Web: barra lateral, lista de mensagens e leitura" width="100%">

</div>

> [!NOTE]
> As capturas de tela usam **dados fictícios**. Nenhuma conta real aparece aqui.

---

## Sumário

- [O que é](#o-que-é)
- [Recursos](#recursos)
- [Capturas de tela](#capturas-de-tela)
- [Como rodar](#como-rodar)
- [Atalhos de teclado](#atalhos-de-teclado)
- [Como funciona](#como-funciona)
- [Estrutura do projeto](#estrutura-do-projeto)
- [Segurança e privacidade](#segurança-e-privacidade)

## O que é

O **Mail Web** é um leitor e editor de e-mails para contas do **iCloud Mail**. Ele roda no navegador e imita o visual do app Mail do Mac.

Um pequeno servidor em Node.js conversa com o iCloud por **IMAP** (para ler) e **SMTP** (para enviar). A interface é um único arquivo `index.html`, sem frameworks nem etapa de build.

O app foi feito para quem usa iCloud no Windows, no Linux ou em qualquer navegador e sente falta da experiência do Mail do macOS.

## Recursos

### Visual do macOS 26 (Tahoe)
- **Barra lateral flutuante em vidro**, com desfoque e cantos arredondados. Ela não mostra barra de rolagem e pode ser escondida.
- **Barra de ferramentas em cápsulas Liquid Glass**, agrupadas como no Mac: escrever · responder/responder a todos/encaminhar · arquivar/apagar/lixo eletrônico · mover · sinalizar.
- **Busca em botão redondo**, que se expande ao clicar.
- **Borda de rolagem suave**: o conteúdo some desfocado por baixo da barra de ferramentas.
- **Modo claro, escuro ou automático** e **8 cores de destaque**.

### Caixa de entrada
- **Categorias**: *Todos*, *Principal*, *Transações*, *Atualizações* e *Promoções*. Os e-mails são classificados pelo remetente, pelo assunto e pelos cabeçalhos. O seletor é animado em vidro e mostra um ponto azul quando há mensagens não lidas.
- **Caixas Inteligentes**: Não Lidas, Sinalizadas, Com Anexos, Hoje e Envio Programado.
- **Pastas do iCloud**: criar pastas e subpastas, apagar pastas e esvaziar Lixo e Lixo Eletrônico.
- **Arrastar e soltar** mensagens para mover entre pastas, e **menus de contexto** com o botão direito.
- **Fotos dos remetentes** pelo Gravatar ou pelo logotipo do domínio da empresa, com iniciais coloridas como alternativa.
- Busca local instantânea. Com **Enter**, a busca percorre a pasta inteira no servidor.

### Escrever
- **Editor de texto rico**: estilos de parágrafo, fontes, tamanhos, negrito, itálico, sublinhado, tachado, cor, alinhamento, listas, recuo, links e linha divisória.
- **Imagens coladas ou inseridas**, que podem ser redimensionadas e alinhadas. Elas são enviadas como anexos embutidos (`cid:`), que aparecem em qualquer cliente de e-mail.
- **Anexos**, **Cc/Cco**, **rascunhos** salvos no iCloud e **modo tela cheia**.
- **Envio programado**: escolha data e hora, e o servidor envia sozinho.
- **Desfazer envio**: 5 segundos para cancelar, com uma animação de confirmação.

### Ajustes
Uma janela no estilo dos Ajustes do macOS, com abas **Geral**, **Contas**, **Visualização** e **Barra Lateral**. Nela você muda o nome, a aparência, a cor de destaque, as categorias, as fotos, os contadores e os favoritos, e esconde pastas. Os ajustes ficam salvos no navegador.

## Capturas de tela

| Modo escuro | Escrevendo uma mensagem |
|:---:|:---:|
| <img src="docs/screenshots/dark.png" alt="Modo escuro"> | <img src="docs/screenshots/compose.png" alt="Janela de nova mensagem"> |
| **Ajustes em abas** | **Menu “…” da lista** |
| <img src="docs/screenshots/settings.png" alt="Ajustes"> | <img src="docs/screenshots/menu.png" alt="Menu de opções"> |

## Como rodar

### Pré-requisitos
- [Node.js](https://nodejs.org/) **18 ou mais recente**.
- Uma conta do iCloud com uma **senha de app**. A senha normal do Apple ID não funciona por IMAP.
  1. Acesse [account.apple.com](https://account.apple.com) → **Iniciar sessão e segurança** → **Senhas de app**.
  2. Gere uma senha nova (por exemplo, “Mail Web”) e guarde-a.

### Instalação

```powershell
git clone https://github.com/niccolasrangel/email-web.git
```

```powershell
cd email-web
```

```powershell
npm install
```

```powershell
npm start
```

Abra **http://localhost:3000** e entre com o seu e-mail do iCloud e a senha de app.

Durante o desenvolvimento, use `npm run dev`: o servidor reinicia sozinho quando você altera o `server.js`.

### Variáveis de ambiente (opcional)

| Variável | Para que serve |
|---|---|
| `SESSION_SECRET` | Chave usada para criptografar as sessões e as credenciais dos envios programados. **Defina uma chave própria e longa**, porque sem ela o servidor usa uma chave padrão. |
| `VERCEL` | Definida automaticamente na Vercel. Com ela, o servidor não abre uma porta e exporta o app para as funções serverless. |

No PowerShell:

```powershell
$env:SESSION_SECRET = "uma-frase-longa-e-aleatoria"; npm start
```

## Atalhos de teclado

No macOS, use <kbd>⌘</kbd> no lugar de <kbd>Ctrl</kbd>.

| Ação | Atalho |
|---|---|
| Nova mensagem | <kbd>Ctrl</kbd> + <kbd>N</kbd> |
| Responder / Responder a todos | <kbd>Ctrl</kbd> + <kbd>R</kbd> / <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>R</kbd> |
| Encaminhar | <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>F</kbd> |
| Marcar como lida/não lida | <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>U</kbd> |
| Sinalizar | <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>L</kbd> |
| Nova pasta | <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>N</kbd> |
| Buscar | <kbd>Ctrl</kbd> + <kbd>F</kbd> |
| Apagar mensagem | <kbd>Delete</kbd> / <kbd>Backspace</kbd> |
| Mensagem anterior / seguinte | <kbd>↑</kbd> / <kbd>↓</kbd> |
| Enviar | <kbd>Ctrl</kbd> + <kbd>Enter</kbd> |
| Salvar rascunho | <kbd>Ctrl</kbd> + <kbd>S</kbd> |
| Tela cheia ao escrever | <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>F</kbd> |
| Negrito / Itálico / Sublinhado | <kbd>Ctrl</kbd> + <kbd>B</kbd> / <kbd>I</kbd> / <kbd>U</kbd> |
| Inserir link | <kbd>Ctrl</kbd> + <kbd>K</kbd> |
| Desfazer envio | <kbd>Ctrl</kbd> + <kbd>Z</kbd> (nos 5 segundos após enviar) |
| Fechar janela, menu ou diálogo | <kbd>Esc</kbd> |

## Como funciona

```mermaid
flowchart LR
    A["Navegador<br/>public/index.html"] -- "fetch /api/*<br/>(cabeçalho x-session)" --> B["Servidor Express<br/>server.js"]
    B -- "IMAP (imapflow)<br/>imap.mail.me.com:993" --> C[("iCloud Mail")]
    B -- "SMTP (nodemailer)<br/>smtp.mail.me.com:587/465" --> C
    B -. "envios programados" .-> D["scheduled.json"]
```

- **Login**: o servidor testa a conta no IMAP e devolve um token de sessão criptografado com **AES-256-GCM**. O token permite que o app funcione até em servidores sem memória fixa, como a Vercel.
- **Leitura**: as mensagens são buscadas por IMAP e processadas com `mailparser`. O servidor também classifica cada e-mail em uma categoria.
- **Envio**: as imagens coladas no editor viram anexos embutidos, e a mensagem sai por SMTP com uma cópia salva em *Enviados*.
- **Envio programado**: fica em `scheduled.json`, e o servidor verifica a fila a cada 20 segundos.

### API

| Método | Rota | Descrição |
|---|---|---|
| `POST` | `/api/login` · `/api/logout` | Entrar e sair |
| `GET` | `/api/folders` | Pastas e contadores |
| `GET` | `/api/smart` | Contadores das Caixas Inteligentes |
| `GET` | `/api/messages?folder=&smart=&q=&limit=` | Lista de mensagens |
| `GET` | `/api/message/:uid` | Mensagem completa |
| `GET` | `/api/attachment/:uid/:i` | Baixar anexo |
| `POST` / `DELETE` | `/api/folder` | Criar / apagar pasta |
| `POST` | `/api/empty` | Esvaziar pasta |
| `POST` | `/api/action` | Ler, sinalizar, mover, arquivar, apagar… |
| `POST` | `/api/draft` | Salvar rascunho |
| `POST` | `/api/send` | Enviar |
| `GET` / `POST` / `DELETE` | `/api/scheduled` · `/api/schedule` | Envios programados |

## Estrutura do projeto

```text
mail-web/
├── server.js            # API Express: IMAP, SMTP, sessões e envio programado
├── public/
│   ├── index.html       # toda a interface (HTML + CSS + JS, sem build)
│   └── favicon.svg
├── docs/screenshots/    # imagens deste README
└── package.json
```

## Segurança e privacidade

- O servidor escuta apenas em **127.0.0.1**, ou seja, só a sua máquina acessa.
- As sessões ficam na memória. A senha de app só vai para o disco dentro de `scheduled.json`, criptografada, quando você programa um envio. Esse arquivo está no `.gitignore`.
- Use sempre uma **senha de app**, que pode ser revogada a qualquer momento em [account.apple.com](https://account.apple.com), e defina `SESSION_SECRET`.
- As fotos dos remetentes são buscadas no Gravatar e no serviço de favicons do Google. Se preferir, desative-as em **Ajustes → Visualização**.

---

<div align="center">
<sub>Projeto pessoal, sem vínculo com a Apple. “iCloud”, “Mail” e “macOS” são marcas da Apple Inc.</sub>
</div>

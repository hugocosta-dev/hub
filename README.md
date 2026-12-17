# Meus Links — Gerenciador Pessoal de Favoritos

Seu próprio hub pessoal de links e favoritos (alternativa privada aos Favoritos do navegador), salvo no seu servidor em banco **SQLite** e sincronizado em qualquer navegador ou celular.

Zero dependências externas (Python 3 padrão + HTML/CSS/JS puros), leve, rápido e pronto para deploy via **Dockerfile** no **Dokploy**.

---

## Recursos

- **Inserir, editar e excluir links** diretamente na interface (se você digitar `github.com`, `https://` é completado automaticamente).
- **Pastas / categorias personalizáveis** (criar, renomear e excluir pastas — ao excluir uma pasta, os links são mantidos em *Sem pasta*).
- **Busca rápida instantânea** por título, URL, descrição ou pasta (atalho `/` no teclado).
- **Fixar no topo** para manter os links mais usados sempre destacados primeiro.
- **Proteção por senha simples** com sessão em cookie `HttpOnly` válida por 30 dias.
- **Backup em JSON** (exportar e importar sem duplicar URLs).

---

## Estrutura de Arquivos

```text
.
├── server.py          # Backend Python puro (stdlib + SQLite + auth)
├── Dockerfile         # Imagem leve python:3.12-slim pronta para Dokploy
├── .dockerignore
├── .env.example       # Exemplo de variáveis de ambiente
├── .gitignore
├── README.md
└── public/            # Frontend (HTML, CSS e JS puros)
    ├── index.html
    ├── style.css
    ├── script.js
    └── assets/
        └── favicon.svg
```

---

## Rodar Localmente

Requer apenas **Python 3.10+** (sem `pip install` e sem `npm`):

```bash
python server.py
```

Depois acesse `http://127.0.0.1:8080`.
- No primeiro acesso (se `APP_PASSWORD` não estiver definida no ambiente), o próprio site pedirá para você criar sua senha de acesso.
- O banco é criado automaticamente em `./data/bookmarks.db`.

Opcionalmente, para testar com senha fixa via variável de ambiente no PowerShell:

```powershell
$env:APP_PASSWORD="minha-senha-segura"
python server.py
```

---

## Deploy no Dokploy (Dockerfile + SQLite Persistente)

### 1. Configurar o Registro A no DNS

No painel do seu provedor de DNS:
1. Crie um registro tipo **A**:
   - **Nome / Host**: subdomínio desejado (ex.: `links` para `links.seudominio.com`)
   - **Valor / IPv4**: IP público da VPS onde o Dokploy está instalado
   - **TTL**: Automático ou `300`
2. Se usar Cloudflare, deixe inicialmente em **DNS only (nuvem cinza)** até o certificado Let's Encrypt ser emitido.

### 2. Criar a Application no Dokploy

1. Suba esta pasta para um repositório Git (GitHub, GitLab, Gitea ou Bitbucket).
2. No **Dokploy**, clique em **Create Service → Application**.
3. Em **General**:
   - Conecte o repositório e a branch principal (ex.: `main`).
   - **Build Type**: selecione **Dockerfile** (`Dockerfile Path`: `./Dockerfile`).

### 3. Configurar Variáveis de Ambiente

Na aba **Environment** da Application, adicione:

```env
APP_PASSWORD=sua-senha-forte-aqui
DATA_DIR=/data
PORT=8080
```

> **Dica:** se você não definir `APP_PASSWORD`, o sistema permite criar a senha na primeira tela do navegador (salva com hash PBKDF2-SHA256 no SQLite). Definir `APP_PASSWORD` no Dokploy facilita trocar a senha depois apenas editando a variável e reiniciando o container.

### 4. Montar Volume Persistente (Essencial!)

Para que seus links **não sejam perdidos** a cada novo deploy ou reinicialização do container:

1. Abra a aba **Advanced → Mounts** (ou **Volumes**) da Application no Dokploy.
2. Clique em **Add Volume** (Volume Mount):
   - **Volume Name**: `hub-links-data`
   - **Mount Path**: `/data`
3. Salve e clique em **Deploy**.

### 5. Configurar Domínio e HTTPS (Let's Encrypt)

1. Abra a aba **Domains** e clique em **Add Domain**:
   - **Host**: `links.seudominio.com`
   - **Path**: `/`
   - **Container Port**: `8080`
   - **HTTPS**: ativado (`ON`)
   - **Certificate**: `Let's Encrypt`
2. Clique em **Create**. O Traefik emitirá e renovará o certificado TLS automaticamente.
3. Acesse `https://links.seudominio.com`, digite sua senha e comece a salvar seus links de qualquer dispositivo!

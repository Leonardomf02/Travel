# Guia — Deploy grátis e sempre online no Oracle Cloud

Guia completo: criar VM ARM gratuita na Oracle Cloud, instalar Docker + Caddy (HTTPS automático), e fazer deploy de **vários projectos** na mesma máquina, cada um no seu subdomínio.

Recursos que vais ter, **gratuitos para sempre**:
- 4 vCPU ARM (Ampere A1)
- 24 GB RAM
- 200 GB disco
- 10 TB tráfego/mês
- IP público fixo
- HTTPS automático

Tempo total de setup: ~1h30 na primeira vez. Para projectos seguintes: 10 min.

---

## Índice

1. [Criar conta Oracle Cloud](#1-criar-conta-oracle-cloud)
2. [Criar a VM ARM](#2-criar-a-vm-arm)
3. [Abrir portas (firewall)](#3-abrir-portas-firewall)
4. [Ligar por SSH](#4-ligar-por-ssh)
5. [Setup inicial da VM](#5-setup-inicial-da-vm)
6. [Instalar Docker](#6-instalar-docker)
7. [Configurar Caddy (reverse proxy + HTTPS)](#7-configurar-caddy-reverse-proxy--https)
8. [Domínio gratuito (DuckDNS) ou próprio](#8-domínio)
9. [Deploy do primeiro projecto (exemplo: Travel)](#9-deploy-do-primeiro-projecto)
10. [Adicionar mais projectos](#10-adicionar-mais-projectos)
11. [Anti-idle (evitar reclaim)](#11-anti-idle-evitar-reclaim-da-oracle)
12. [Backups](#12-backups)
13. [Troubleshooting comum](#13-troubleshooting)

---

## 1. Criar conta Oracle Cloud

1. Vai a https://www.oracle.com/cloud/free/ → **Start for free**
2. Preencher: email, país (escolhe Portugal), telefone real (recebes SMS)
3. Pede cartão de crédito (apenas para verificar identidade — **NÃO cobra nada** enquanto ficares no Always Free)
4. Escolher uma **home region** próxima: `Frankfurt`, `London` ou `Madrid` (Madrid é o mais próximo de Portugal).
   - **Atenção**: a home region não muda depois. Escolhe bem.
5. Verificação por email/SMS, criar password.

A conta demora 5-15 min a ficar activa.

> ⚠️ Quando a conta estiver activa, **NÃO faças upgrade para "pay as you go"** mesmo que sugiram. Fica no **Always Free**.

---

## 2. Criar a VM ARM

1. Faz login na [Oracle Cloud Console](https://cloud.oracle.com)
2. Menu (☰) → **Compute** → **Instances** → **Create Instance**
3. Configurações:

| Campo | Valor |
|---|---|
| Name | `servidor` (ou o que quiseres) |
| Image | **Canonical Ubuntu 22.04** |
| Shape | Clica **Change shape** → **Ampere** → `VM.Standard.A1.Flex` |
| OCPUs | **4** |
| Memory | **24 GB** |
| Networking | Default (cria nova VCN automaticamente) |
| Public IPv4 address | **Assign a public IPv4 address** ✅ |
| SSH keys | **Generate a key pair for me** → descarrega **AS DUAS** chaves (privada + pública) |

4. **Create**. Pode demorar e dar erro "Out of capacity" — é o problema mais comum do Oracle. Soluções:
   - Tenta noutra zona (AD-1, AD-2, AD-3) na mesma região
   - Tenta a horas diferentes (manhã cedo PT funciona melhor)
   - Tenta com 2 cores + 12GB se não conseguires os 4+24
   - Persiste — abre nova issue de cada vez

5. Quando criar, vai aparecer o **IP público**. Anota-o (ex: `141.94.x.x`).

6. Guarda a chave privada (`.key`) num sítio seguro. No Mac, move-a para `~/.ssh/`:
   ```bash
   mv ~/Downloads/ssh-key-*.key ~/.ssh/oracle.key
   chmod 600 ~/.ssh/oracle.key
   ```

---

## 3. Abrir portas (firewall)

Por defeito a Oracle só tem a porta 22 (SSH) aberta. Precisas abrir 80 e 443 para HTTP/HTTPS.

### 3.1 Na Oracle Console (security list)

1. Na página da VM, clica no **Virtual Cloud Network** (link em "Primary VNIC")
2. **Security Lists** → **Default Security List**
3. **Add Ingress Rules**, uma de cada vez:

| Source CIDR | IP Protocol | Destination Port |
|---|---|---|
| 0.0.0.0/0 | TCP | 80 |
| 0.0.0.0/0 | TCP | 443 |

### 3.2 Na VM (iptables do Ubuntu — Oracle usa por defeito)

Depois de teres SSH (passo 4), corre na VM:

```bash
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo netfilter-persistent save
```

---

## 4. Ligar por SSH

Do teu Mac:

```bash
ssh -i ~/.ssh/oracle.key ubuntu@<IP_PUBLICO>
```

(O user é `ubuntu` no Ubuntu image.)

Para não escrever isto sempre, cria `~/.ssh/config`:

```
Host oracle
    HostName 141.94.x.x
    User ubuntu
    IdentityFile ~/.ssh/oracle.key
```

A partir daí basta: `ssh oracle`.

---

## 5. Setup inicial da VM

```bash
# Update do sistema
sudo apt update && sudo apt upgrade -y

# Pacotes úteis
sudo apt install -y curl wget git ufw htop netfilter-persistent

# Timezone Portugal
sudo timedatectl set-timezone Europe/Lisbon

# Hostname
sudo hostnamectl set-hostname servidor
```

Reboot opcional:
```bash
sudo reboot
```

---

## 6. Instalar Docker

```bash
# Script oficial
curl -fsSL https://get.docker.com | sudo sh

# Adicionar user ao grupo docker (não precisares de sudo sempre)
sudo usermod -aG docker $USER

# Logout/login para aplicar
exit
```

Volta a ligar (`ssh oracle`) e testa:
```bash
docker run hello-world
```

Docker Compose já vem incluído (`docker compose ...`).

---

## 7. Configurar Caddy (reverse proxy + HTTPS)

O Caddy é o que faz a magia: olha para o domínio que o utilizador escreveu no browser e encaminha para o container certo. Trata também do HTTPS automaticamente (Let's Encrypt).

### Estrutura

Vamos ter uma pasta organizada para todos os projectos:

```bash
mkdir -p ~/apps/caddy
cd ~/apps/caddy
```

Cria `~/apps/caddy/Caddyfile` (ver exemplo em [`examples/Caddyfile.example`](examples/Caddyfile.example)).

Cria `~/apps/caddy/docker-compose.yml`:

```yaml
services:
  caddy:
    image: caddy:2-alpine
    container_name: caddy
    restart: unless-stopped
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile
      - caddy_data:/data
      - caddy_config:/config
    networks:
      - web

networks:
  web:
    name: web

volumes:
  caddy_data:
  caddy_config:
```

Arrancar:
```bash
docker compose up -d
```

Todos os projectos vão estar na network `web` para o Caddy os conseguir alcançar.

---

## 8. Domínio

Tens 2 opções:

### Opção A — DuckDNS (grátis, subdomínios `.duckdns.org`)

1. https://www.duckdns.org → login com Google/GitHub
2. Cria um subdomínio (ex: `meuservidor.duckdns.org`)
3. Mete o IP público da VM
4. Para cada projecto cria outro: `travel.duckdns.org`, `outroapp.duckdns.org`, etc.

### Opção B — Domínio próprio (recomendado, ~€3-5/ano)

1. Compra num registar: [Namecheap](https://www.namecheap.com), [Porkbun](https://porkbun.com), [Cloudflare](https://www.cloudflare.com/products/registrar/)
2. Procura `.xyz`, `.site`, `.online` — costumam custar €1-3/ano
3. Em **DNS settings** adiciona:
   - Type `A`, Name `@`, Value `<IP_VM>`
   - Type `A`, Name `*`, Value `<IP_VM>` (wildcard para subdomínios)
4. Espera ~10 min a propagar

---

## 9. Deploy do primeiro projecto

Exemplo com o **Travel Planner** (mas o padrão serve para qualquer projecto).

### 9.1 Clonar o repo na VM

```bash
mkdir -p ~/apps && cd ~/apps
git clone https://github.com/<teu-user>/Travel.git travel
cd travel
```

### 9.2 Configurar `.env` do backend

```bash
nano backend/.env
```

Cola:
```
SERPAPI_KEY=a_tua_chave
```

### 9.3 Adicionar Dockerfiles e docker-compose

Copia os exemplos de `deploy/examples/` (já no repo):
- `backend/Dockerfile` ← `examples/Dockerfile.fastapi.example`
- `frontend/Dockerfile` ← `examples/Dockerfile.react.example`
- `docker-compose.yml` ← `examples/docker-compose.travel.yml`

### 9.4 Adicionar regra ao Caddy

Edita `~/apps/caddy/Caddyfile` e adiciona:

```
travel.exemplo.xyz {
    handle /api/* {
        reverse_proxy travel-backend:8000
    }
    handle {
        reverse_proxy travel-frontend:80
    }
}
```

Recarrega o Caddy:
```bash
cd ~/apps/caddy && docker compose restart
```

### 9.5 Arrancar o projecto

```bash
cd ~/apps/travel
docker compose up -d --build
```

Em ~30s o site está em `https://travel.exemplo.xyz` com HTTPS automático.

---

## 10. Adicionar mais projectos

Para cada projecto novo:

1. **Clona** em `~/apps/<nome>/`
2. **Dockerfile + docker-compose.yml** no projecto (usa os exemplos como template)
3. **Garante** que o `docker-compose.yml` conecta à network externa `web`:
   ```yaml
   networks:
     default:
       name: web
       external: true
   ```
4. **Adiciona** regra ao `Caddyfile`
5. **Subdomínio** apontado para o IP
6. `docker compose up -d --build` no projecto + `docker compose restart` no Caddy

É só isso. **Não precisas mexer em portas** — o Caddy lida com tudo. Cada container fala com o Caddy pela network interna do Docker.

---

## 11. Anti-idle (evitar reclaim da Oracle)

A Oracle pode reclamar VMs idle (CPU < 20% durante 7 dias). Solução: cronjob trivial.

```bash
crontab -e
```

Adiciona:
```cron
*/5 * * * * /usr/bin/uptime > /tmp/keepalive.log 2>&1
```

Se tiveres pouco tráfego e quiseres garantir, podes correr algo um pouco mais pesado de vez em quando:
```cron
0 */2 * * * /usr/bin/openssl speed -seconds 30 sha256 > /dev/null 2>&1
```

---

## 12. Backups

A VM tem 200GB de disco. Os SQLite ficam nos volumes Docker. Para backup:

### Backup manual
```bash
cd ~/apps/travel
docker compose exec backend tar czf - /app/travel.db > ~/backups/travel-$(date +%F).tar.gz
```

### Snapshot do disco inteiro (na Oracle)
Console → Compute → **Boot Volume** da VM → **Create Boot Volume Backup**. Os primeiros 5 backups estão incluídos no free tier.

### Sincronizar para o teu Mac
```bash
# No Mac
rsync -avz oracle:~/backups/ ~/Travel-backups/
```

---

## 13. Troubleshooting

**"Out of capacity" ao criar VM**
- O recurso mais escasso da Oracle. Tenta outra zona/dia. Pode demorar dias.
- Há scripts que tentam automaticamente (procura "oracle cloud capacity script" no GitHub).

**SSH com "Permission denied"**
- Verifica `chmod 600 ~/.ssh/oracle.key`
- Confirma user `ubuntu` (não `root`)

**Site não carrega, browser fica a girar**
- Verifica portas 80/443 nos **dois** sítios: Security List da Oracle **E** iptables na VM (passo 3.2)
- `sudo iptables -L -n` para ver regras

**Caddy não obtém HTTPS**
- Verifica que o DNS já propagou: `dig travel.exemplo.xyz`
- Vê logs: `docker logs caddy`
- Confirma que o domínio aponta para o IP certo

**Container não arranca**
- `docker compose logs -f <serviço>`
- Falhas comuns: variáveis de ambiente em falta, porta já em uso, volume mal montado

**Memória cheia / lentidão**
- `htop` para ver
- `docker stats` para ver consumo por container
- Adiciona swap:
  ```bash
  sudo fallocate -l 4G /swapfile
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile && sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
  ```

---

## Comandos cheat-sheet

```bash
# Ligar à VM
ssh oracle

# Ver projectos a correr
docker ps

# Ver logs de um projecto
cd ~/apps/<projecto> && docker compose logs -f

# Restart um projecto
cd ~/apps/<projecto> && docker compose restart

# Update um projecto (depois de git push)
cd ~/apps/<projecto> && git pull && docker compose up -d --build

# Recarregar config do Caddy
cd ~/apps/caddy && docker compose restart

# Uso de recursos
htop
docker stats
df -h
```

---

## Links úteis

- [Oracle Cloud Console](https://cloud.oracle.com)
- [Docs Always Free](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)
- [Caddy docs](https://caddyserver.com/docs/)
- [DuckDNS](https://www.duckdns.org)
- [Porkbun (domínios baratos)](https://porkbun.com)

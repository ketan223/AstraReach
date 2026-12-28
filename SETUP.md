# AstraReach setup guide

## Windows quick start

1. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) and start it. Wait for the Docker engine to be ready. Internet access is needed for the first build.
2. Download the [portable ZIP](https://github.com/ketan223/AstraReach/archive/refs/heads/portable.zip). Right-click it, select **Extract All**, and open the folder containing `Start.cmd` and `compose.yaml`.
3. Double-click `Start.cmd`. Keep the terminal open until the build finishes. The first launch can take several minutes.
4. Open the [main dashboard](http://127.0.0.1:5000/) and the **HR Email Finder** in the dashboard sidebar. Start.cmd opens the dashboard automatically. Select HR Email Finder in the sidebar.

Each installation has its own Docker volume and starts with empty sender accounts and sent history. Search results depend on the availability of public websites and search engines.

## Clone with Git

Open PowerShell in the directory where you want the project and run

```powershell
git clone --branch portable --single-branch https://github.com/ketan223/AstraReach.git AstraReach
cd AstraReach
.\Start.cmd
```

The default GitHub branch is main. Use the command above to get the Docker version. On subsequent visits, start Docker Desktop, open the AstraReach folder and run `.\Start.cmd` again. Saying “run it” to an AI coding agent requires that agent to have access to the project and permission to run local commands.

## Personal setup

Open the generated `.env` file in a text editor. Keep the SEARCH_SECRET line and add your own details

```dotenv
PROFILE_NAME=Your Full Name
PROFILE_EMAIL=you@example.com
```

Run Start.cmd again. In the main dashboard, click **+ Add sender** and enter your own Gmail address and [Google app password](https://myaccount.google.com/apppasswords). Upload your résumé PDF and review the subject, body, signature and attachment. Sending requires your own setup and explicit start. Keep credentials and personal history out of Git.

## Search for companies

Open the dashboard, select **HR Email Finder** in the sidebar, and run a search. SearXNG searches public web pages and the Finder checks company careers pages for published hiring contacts. Review the source URLs and results before using them. Search providers may throttle or block requests.

## Optional Mistral AI

In PowerShell, from the project folder, run

```powershell
docker compose --profile ai up -d --build --wait
docker compose exec ollama ollama pull ministral-3:8b
```

The model download requires several GB of disk space and sufficient RAM. Use the AI profile on future starts with `docker compose --profile ai up -d --build --wait`. The Finder can use the local model for planning and review when available.

## macOS and Linux

Install Docker with Compose v2. In the extracted folder run

```sh
test -f .env || (umask 077 && echo "SEARCH_SECRET=$(openssl rand -hex 32)" > .env)
docker compose up -d --build --wait
```

Open the dashboard and select **HR Email Finder** in the sidebar. Follow the personal setup instructions for your own account.

## Stop and troubleshoot

```powershell
docker compose ps
docker compose logs --tail 50
docker compose down
```

Run these commands in the folder containing compose.yaml. Down stops the services and keeps the volume. Adding `-v` deletes the volume and its data. If startup fails, check that Docker is running and ports 5000 and 15061 are free. Use the same project folder to retain your workspace.


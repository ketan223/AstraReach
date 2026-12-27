# HR outreach workspace

**[Read the complete setup guide](SETUP.md)**

## Install on a new laptop

**[Download the portable ZIP](https://github.com/ketan223/AstraReach/archive/refs/heads/portable.zip)** for a fresh workspace. Each installation starts with empty contacts, sender accounts and sent history. The default **Code → Download ZIP** on `main` gives you the development version.

### Windows quick start

1. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/), open it and wait for the Linux engine to start.
2. Right-click the downloaded ZIP, choose **Extract All**, then open the folder containing **Start.cmd**.
3. Double-click **Start.cmd**. Keep the terminal open while Docker downloads and builds the services. The first run needs internet and can take several minutes.
4. The [dashboard](http://127.0.0.1:5000/) opens automatically. Follow [Personal setup](https://github.com/ketan223/AstraReach/blob/portable/README.md#personal-setup) before sending your first email.

For future sessions, open Docker Desktop and double-click **Start.cmd** in the same folder. If the services are already running, open the dashboard directly. The [hiring email finder](http://127.0.0.1:15061/) runs alongside it.

### Clone with Git

To get the portable version from a terminal, run:

```sh
git clone --branch portable --single-branch https://github.com/ketan223/AstraReach.git mail-portable
cd mail-portable
```

On Windows, open **Start.cmd** in that folder. On [macOS and Linux](https://github.com/ketan223/AstraReach/blob/portable/README.md#macos-and-linux), use Docker Compose.

## macOS and Linux

Install Docker with Compose v2. In the extracted folder run:

    test -f .env || (umask 077 && echo "SEARCH_SECRET=$(openssl rand -hex 32)" > .env)
    docker compose up -d --build --wait

Open the [dashboard](http://127.0.0.1:5000/) after the services start.

## Personal setup

1. Open the generated `.env` in a text editor. Keep the existing SEARCH_SECRET line and add the two lines below with your own details. Save the file as `.env`, without a .txt extension.

   ```dotenv
   PROFILE_NAME=Your Full Name
   PROFILE_EMAIL=you@example.com
   ```

2. Run **Start.cmd** again on Windows or repeat the Compose startup command on macOS and Linux.
3. Click **+ Add sender**. Enter your Gmail address and a [Google app password](https://myaccount.google.com/apppasswords). Keep credentials out of Git.
4. Upload your résumé PDF. Review the role, subject, signature and attachment. Replace sample text and send a test to yourself before starting outreach.

## Stop and restart

Open a terminal in the folder containing `compose.yaml`. Run `docker compose down` to stop services and keep your data. The Docker volume contains sender credentials and history. Adding `-v` deletes the volumes. On your next visit, use the same startup steps and folder.

## Troubleshooting

| Issue | What to do |
| --- | --- |
| Start.cmd is missing | Extract the portable ZIP and open the folder containing compose.yaml. If you cloned main, use the portable clone command above in a new folder. |
| Docker engine is unavailable | Open Docker Desktop, wait for the engine to start and retry Start.cmd. |
| Browser did not open | Run `docker compose ps` and open http://127.0.0.1:5000/ once the dashboard is healthy. |
| Port already in use | Check for another workspace using port 5000 or 15061. Stop that instance before retrying. |
| Build or startup failed | Run `docker compose logs --tail 50` in the project folder. Check the terminal for build errors before closing it. |

## Optional local AI

Run docker compose --profile ai up -d --build and then docker compose exec ollama ollama pull ministral-3:8b. Allow several GB of disk and RAM. Use --profile ai on subsequent starts for AI checks. Search engines can throttle queries.

## Optional previous contacts

Only if the owner shared a file privately, place contacted.enc in optional/ and save the password as contact-key.txt in the project root. From PowerShell run:

    Get-Content contact-key.txt | docker run --rm -i -v "${PWD}:/export" -w /export node:22-bookworm-slim node optional/export.cjs

The output contacted.csv is for reference. A sent record does not establish delivery or the recipient's role. The dashboard never imports this file automatically. Store the file and password privately.

## CSV batches

Open Manual Raw Emails and pick the entire CSV once. Use company,email or email as the header, with one address per line in the final column. Duplicate addresses are removed within the file. The default and maximum batch size is 700 addresses. Choose a batch number and click Preview batch. This replaces the draft recipients with that batch. Review before sending. Increment the batch number for the next group. Re-select the file after refreshing. Preview does not write to history or start sending.

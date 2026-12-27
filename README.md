# HR outreach workspace

## Windows

Install Docker Desktop with Linux containers and open it. Download this branch as a ZIP, extract it and double-click **Start.cmd**. The first build requires internet. Wait for the browser to open at http://127.0.0.1:5000/ . The local hiring finder runs at http://127.0.0.1:15061/ . No host Node installation is required.

## macOS and Linux

Install Docker with Compose v2. In the extracted folder run:

    test -f .env || (umask 077 && echo "SEARCH_SECRET=$(openssl rand -hex 32)" > .env)
    docker compose up -d --build --wait

## Personal setup

Add your own details to the generated .env file on separate lines:

    PROFILE_NAME=Your Full Name
    PROFILE_EMAIL=you@example.com

Run the launcher again. Upload your PDF, add your own sender through the dashboard and review the template, signature, role, recipient and attachment before starting. Replace any sample text. Start in manual mode. The initial company catalog and sent history are empty. Discovery depends on source availability.

A local Docker volume stores mail settings, including app passwords, and history. Restrict Docker access to trusted users. Use docker compose down to stop while retaining data. Avoid down -v for a working installation. Keep ports 5000 and 15061 free. Check docker compose logs --tail 50 if startup fails.

## Optional local AI

Run docker compose --profile ai up -d --build and then docker compose exec ollama ollama pull ministral-3:8b. Allow several GB of disk and RAM. Use --profile ai on subsequent starts for AI checks. Search engines can throttle queries.

## Optional previous contacts

Only if the owner shared a file privately, place contacted.enc in optional/ and save the password as contact-key.txt in the project root. From PowerShell run:

    Get-Content contact-key.txt | docker run --rm -i -v "${PWD}:/export" -w /export node:22-bookworm-slim node optional/export.cjs

The output contacted.csv is for reference. A sent record does not establish delivery or the recipient's role. The dashboard never imports this file automatically. Store the file and password privately.

## CSV batches

Open Manual Raw Emails and pick the entire CSV once. Use company,email or email as the header, with one address per line in the final column. Duplicate addresses are removed within the file. The default and maximum batch size is 700 addresses. Choose a batch number and click Preview batch. This replaces the draft recipients with that batch. Review before sending. Increment the batch number for the next group. Re-select the file after refreshing. Preview does not write to history or start sending.

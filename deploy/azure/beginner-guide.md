# MediaFlow: simple project and Azure guide

## What is MediaFlow?

MediaFlow is a website for working with pictures, sound files, and videos. You upload a file, choose what you want done, wait for the job to finish, then see or download the result.

Examples:

- Make a picture smaller or change its format.
- Find objects in a picture or video.
- Turn spoken audio into written words.
- Join or compare files.

Think of the app like a small media shop:

- **Website:** the front desk where you upload files and see results.
- **API:** the receptionist that accepts your request.
- **Queue:** a waiting list for jobs.
- **Worker:** a staff member who does the time-consuming work.
- **Celery:** the job coordinator that sends work to the waiting list and lets workers pick it up. Redis is where that waiting list is kept.
- **Database:** a notebook that remembers jobs and their status.
- **Storage:** the shelves where uploaded files and results are kept.

## The project journey

### First: running on your computer

The local version starts several pieces together using Docker Compose (a tool that starts the app and its helpers). You open `http://localhost:8000` on your own computer.

The local setup has **three workers**. When you upload a file, the app adds a job to the waiting list. One available worker picks it up, processes it, and saves the result. The database, waiting list, and files are all kept in local containers or folders.

See the local setup in [docker-compose.yml](../../docker-compose.yml).

### Then: running in Azure

An earlier Azure version ran on one virtual machine (a rented computer in the cloud). The newer setup splits the work across separate Azure services. That makes it easier to run the website, API, and workers separately.

```text
You use the website
        ↓
Website sends your request to the app
        ↓
App writes down the job and puts it on the waiting list
        ↓
Worker takes the job, works on the file, and saves the result
        ↓
You see the finished job and download the result
```

The Azure worker currently has permission to run **up to one worker at a time**. It may stop when there is no work waiting. The local setup has three, so local processing can handle more jobs at once. Allowing more Azure workers is possible, but it can increase the bill.

The app's images (packaged copies of the software) were built on the deployment computer and uploaded to Azure. An Azure build feature was blocked by a subscription policy, so that feature was not used.

## Azure services, in everyday language

The resource names below help you find each item in Azure Portal. Go to **Azure Portal → Resource groups → `mediaflow-rg`**.

| Azure item | Think of it as | What it does |
|---|---|---|
| **Container Apps environment** (`mf-env-nat-aihyjkk4fpna`) | The building | The shared place in Azure where the app's parts run. |
| **Frontend app** (`mediaflow-frontend-prod`) | The front desk | Shows the website you use. |
| **API app** (`mediaflow-api-prod`) | The receptionist | Receives the website's requests and arranges the work. |
| **Worker app** (`mediaflow-worker-prod`) | The staff member | Processes files after a job is placed on the waiting list. It currently runs up to one worker at a time. |
| **Container Registry (ACR)** (`mfaihyjkk4fpna.azurecr.io`) | A cupboard for software packages | Keeps the packaged app copies that Azure uses to start or update the apps. |
| **PostgreSQL database** (`mf-pg-aihyjkk4fpna`) | A notebook | Remembers jobs and their status, such as waiting, running, or finished. |
| **Managed Redis** (`mf-redis-aihyjkk4fpna`) | A waiting-list board | Holds jobs until a worker is ready to process them. |
| **Blob Storage** (`mfaihyjkk4fpna`, container `media`) | A storage shelf | Keeps uploaded files and finished media results. |
| **Azure Files** (share `media`) | A shared work folder | Lets the app and worker access the same working files. |
| **Key Vault** (`mf-kv-aihyjkk4fpna`) | A locked safe | Keeps passwords and connection details. Never show secret values in a presentation or screenshot. |
| **Managed identity** (`mf-id-aihyjkk4fpna`) | An employee ID card | Lets app parts access approved Azure services without putting another password in the app. |
| **Log Analytics** (`mf-law-aihyjkk4fpna`) | A logbook | Collects app messages that help diagnose problems. |
| **Virtual network** (`mf-vnet-aihyjkk4fpna`) | A private road system | Connects the app services to the required cloud services. |
| **NAT Gateway and fixed IP** (`mf-nat-aihyjkk4fpna`, `40.83.93.237`) | A shared return address | Gives the app a predictable address when it connects out to other services. |
| **Database firewall rule** (`aca-nat-egress`) | A gate | Allows database connections from the app's fixed address. |

### What happens when someone submits a job?

1. The website sends the request to the API app.
2. The API writes down the job in PostgreSQL and puts it in Redis's waiting list.
3. The worker takes the job and reads the file from shared storage.
4. The worker processes the file and saves the result to storage.
5. The website checks the job record and shows the result when it is ready.

Azure Container Registry is used when the software is deployed or updated. Key Vault and the managed identity help the apps get the access they need. Log Analytics is used when someone needs to investigate a problem.

## Things that are still there but are not part of the new app

| Item | Simple explanation |
|---|---|
| **Older virtual machine** (`mediaflow-vz3tskwt72uic`) | The earlier cloud computer is still running as a backup option. The current managed website and API use Container Apps instead. |
| **VM network and disk items** (names start with `mediaflow-vz3tskwt72uic`) | These belong to the older virtual machine. Keep them if you need to keep that backup. |
| **Older Container Apps environment** (`mf-env-aihyjkk4fpna`) | An older hosting area remains in the resource group. The current app is in `mf-env-nat-aihyjkk4fpna`. |
| **Azure Container Registry Tasks** | This optional Azure image-building feature was not used because a subscription rule blocked it. The images were built on the deployment computer and then uploaded to the registry. |

## Important things to know

- The old virtual machine and the new managed deployment are **not yet one fully migrated system**. Old database and media files have not been moved to the new managed services.
- Keep the old VM and its supporting resources until you have confirmed you no longer need them.
- This setup is not designed to automatically keep working through every service failure. Automatic backup servers (high availability), private network doors for the database and storage, and a spending alert were not set up.
- The database, Redis, and storage have access checks, but they use cloud addresses reachable over the internet rather than private endpoints.
- The API address may also show a website page. Use the frontend address as the normal website link.

## Mini dictionary: project and Azure words

| Word | Meaning in this project |
|---|---|
| **Job** | One piece of work you ask MediaFlow to do, such as transcribing an audio file. |
| **Frontend** | The part you see and click: the website. |
| **API** | A doorway the website uses to ask the app to do things, such as submit a job or check its progress. |
| **Docker Compose** | A tool that starts the app and its helper programs together on your computer. |
| **Container** | A small, packaged place where one part of the app runs. Think of it as a separate workroom. |
| **Container image** | The packaged instructions and files Azure uses to start a container. In this guide, “image” means software package, not a photo. |
| **Azure Container Apps** | Microsoft's service for running containers without you having to manage each computer yourself. |
| **Environment** | A shared area that groups the app's Container Apps and gives them a way to communicate. |
| **Worker** | A running part of the app that handles jobs in the background. |
| **Celery** | The program MediaFlow uses to send background jobs to workers and coordinate their work. |
| **Queue** | A waiting list of jobs that are not being worked on yet. |
| **Redis** | The service that holds that waiting list so the API and workers can share it. |
| **PostgreSQL / database** | The service that keeps job details and status, like a notebook. It is not the place where the app's large media files are mainly kept. |
| **Blob Storage** | Azure's storage for files such as uploaded media and results. |
| **Azure Files** | A shared folder in Azure that both the API and worker can use. |
| **Managed service** | A service Azure operates for you, such as the database. You use it without managing the underlying computer yourself. |
| **Azure Container Registry (ACR)** | The private cupboard where the packaged app images are stored so Azure can use them. |
| **Azure Container Registry Tasks** | An optional feature that builds those packages inside Azure. It was not used here because an Azure account rule blocked it. |
| **Key Vault / secret** | Key Vault is the locked safe; a secret is a password or private connection detail stored inside it. |
| **Managed identity** | An identity card assigned to an app, showing Azure which services that app is allowed to use. |
| **Log Analytics / logs** | Logs are notes the apps produce while running. Log Analytics collects them so someone can search for clues when there is a problem. |
| **Virtual machine (VM)** | A rented computer in Azure. The older MediaFlow setup ran on one. |
| **Resource group** | A folder in Azure Portal that holds related Azure items for this project. |
| **Virtual network** | A private network space that helps Azure services communicate. |
| **NAT Gateway / fixed IP address** | The NAT Gateway makes the app's outgoing connections use a known address. The database gate allows connections from that address. |
| **Firewall rule** | A rule that says which network connections are allowed through a gate. |
| **Endpoint / address** | A web address used to reach a service, such as the website address or API address. |
| **Scale / replica** | Scaling means running more or fewer copies. One replica means one running copy of the worker app. |
| **Scale to zero** | Letting the worker stop when there is no queued work. This can save money, but the first job may wait while the worker starts again. |
| **High availability** | A design with backups or spare parts so the app is more likely to stay available if something fails. It is not set up for the database or Redis here. |
| **Private endpoint** | A way for an app to reach a service through a private network instead of its public internet address. It was not set up for the database, Redis, or storage here. |
| **Subscription policy** | A rule set on the Azure account that can allow or block certain services or actions. One such rule blocked Azure Container Registry Tasks. |

## Showing the project

1. Open the frontend website and demonstrate a small media job.
2. In Azure Portal, open the `mediaflow-rg` resource group and show the three Container Apps and the database, Redis, storage, registry, Key Vault, and Log Analytics.
3. Explain that the virtual machine is kept as a backup and that its old data has not been moved into the new system.
4. Do not show passwords or secret values.

For the current URLs and more deployment details, see [managed-services.md](./managed-services.md). For the local run instructions, see [README.md](../../README.md).

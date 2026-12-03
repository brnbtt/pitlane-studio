# Pitlane Studio Foundry relay

This Azure Functions app pairs Pitlane Studio installations with an owner-managed approval list. Azure Table Storage holds the device name, request ID, state, timestamps, and a hash of the bearer secret. A studio can check its own state with the bearer token; only approved installations can use Foundry. Denying a pending request and revoking an approved device are terminal for that token. An inference request already admitted when the owner revokes a device may finish.

Public relay: `https://brnbtt-pitlane-relay.azurewebsites.net`.

## Owner commands

From the repository root, sign in to Azure CLI and select the subscription containing `rg-pitlane-studio`:

```powershell
az login
node foundry-relay/owner.js list
node foundry-relay/owner.js approve <requestId>
node foundry-relay/owner.js deny <requestId>
node foundry-relay/owner.js revoke <requestId>
node foundry-relay/owner.js limits <requestId> <rendersPerDay> <decisionsPerDay>
```

Match the request ID shown in the studio to the owner's list before approving. The CLI uses Azure Resource Manager to resolve the app hostname and obtain the `ownerDevices` function's private key on each run. Its Azure caller needs app read and function-key listing permissions. The CLI sends the key in `x-functions-key` to `/api/owner/devices` over HTTPS without printing or storing it. Set `PITLANE_RELAY_FUNCTION_APP` when operating a differently named app in the same resource group.

## Studio API

| Request | Authentication and body | Success |
| --- | --- | --- |
| `POST /api/access/request` | JSON `{ "name": "Studio name" }` | `201` `{ "token", "state": "pending", "requestId" }` |
| `GET /api/access/status` | `Authorization: Bearer <token>` | `200` `{ "state", "requestId" }` |
| `POST /api/render` | Bearer token and multipart `model`, `prompt`, and repeated `image` files (GPT also accepts `image[]`). GPT accepts `n=1`, `size=auto`, `quality=low\|medium\|high`, and `output_format=png`. FLUX also accepts the existing JSON shape: `model`, `prompt`, optional `output_format: "png"`, and inline base64 `input_image`, `input_image_2`, etc. | Foundry JSON |
| `POST /api/decision` | Bearer token and the studio's Microsoft SystemOne or Luna JSON with an explicit `model` and inline JPEGs | Foundry JSON |

Image model IDs: `MAI-Image-2.7`, `MAI-Image-2.7-Flash`, `MAI-Image-2.6`, `MAI-Image-2.6-Flash`, `gpt-image-2`, `gpt-image-1-mini`, `gpt-image-1.5`, `gpt-image-2.5-flare`, `FLUX.2-pro`, `FLUX.2-flex`. Decision model IDs: `Microsoft-Decision-1.1` (mapped to deployment `pitlane-decision-1-1`) and `gpt-6-luna`. The relay sets the upstream endpoint and authorization; it accepts no remote image references, caller credentials, or endpoint overrides. Successful JSON is passed through unchanged. Upstream errors are mapped to public messages without provider diagnostics.

Missing or unknown tokens get `401`; an authenticated device that is pending, denied, or revoked gets `403` on inference, with its `state` and `requestId`. GPT Image edits accept up to 16 inputs; MAI and FLUX edits accept up to five through this relay. The relay accepts up to 8 MiB per render image and 56 MiB per multipart request. Decision requests accept up to four JPEGs, each up to 3 MiB. Pairing is capped at 15 new devices per hour and 50 per UTC day. The default allowance is 12 renders and 40 decisions per device per UTC day, drawn from shared pools of 60 renders and 200 decisions. For each kind of request, an owner-set limit above the default uses a separate allowance; setting the default again rejoins the shared pool. Changing limits preserves the device's usage for the current day. An inference attempt counts when admitted, including a rejected input or failed provider call. Limits return `429`; relay quota responses include `Retry-After`.

## Deploy to Azure

Use the existing `rg-pitlane-studio` group and two existing Foundry accounts. West US 3 supports Flex Consumption with Node.js 24. This uses one scale-to-zero app (no always-ready instances and no Application Insights) and one Standard LRS storage account for the Functions host, deployment blob, and application table. The relay uses the app's managed identity for Table Storage and Foundry. Azure CLI configures its own internal Functions host storage access during app creation.

Flex On Demand provides a monthly grant of 250,000 executions and 100,000 GB-s on eligible subscriptions. West US 3 Azure retail rates checked December 2, 2026 are $0.40 per million executions and $0.000037 per GB-s above the grant. LRS table storage lists at $0.045 per GB-month plus operations. Blob storage, networking, and Foundry inference are billed separately. See [Azure Functions pricing](https://azure.microsoft.com/en-us/pricing/details/functions/) and the [Azure Retail Prices API](https://learn.microsoft.com/en-us/rest/api/cost-management/retail-prices/azure-retail-prices).

Run from `foundry-relay/` with Azure CLI signed in. The provisioning commands require permission to create resources and assign roles in the resource group. Keep the existing storage on subsequent deployments so approvals persist.

```powershell
$rg = 'rg-pitlane-studio'
$app = 'brnbtt-pitlane-relay'
$storage = 'brnbttpitlanerelaywus3'

az storage account create -g $rg -n $storage -l westus3 --sku Standard_LRS --kind StorageV2 --min-tls-version TLS1_2 --allow-blob-public-access false -o none
$storageId = az storage account show -g $rg -n $storage --query id -o tsv
$tableId = "$storageId/tableServices/default/tables/PitlaneRelay"
'{}' | az rest --method put --uri "https://management.azure.com${tableId}?api-version=2023-05-01" --body '@-' -o none
az functionapp create -g $rg -n $app --storage-account $storage --flexconsumption-location westus3 --runtime node --runtime-version 24 --functions-version 4 --instance-memory 2048 --assign-identity '[system]' --https-only true --disable-app-insights true -o none
$principal = az functionapp identity show -g $rg -n $app --query principalId -o tsv
az role assignment create --assignee-object-id $principal --assignee-principal-type ServicePrincipal --role 'Storage Table Data Contributor' --scope $tableId -o none
foreach ($resource in @('brnbtt-pitlane-wus', 'brnbtt-pitlane-test-wus3')) {
  $foundryId = az cognitiveservices account show -g $rg -n $resource --query id -o tsv
  az role assignment create --assignee-object-id $principal --assignee-principal-type ServicePrincipal --role 'Cognitive Services User' --scope $foundryId -o none
}
az functionapp scale config set -g $rg -n $app --maximum-instance-count 5 --trigger-type http --trigger-settings perInstanceConcurrency=2 -o none
az functionapp config appsettings set -g $rg -n $app --settings "PITLANE_RELAY_STORAGE=$storage" 'FUNCTIONS_REQUEST_BODY_SIZE_LIMIT=58720256' -o none
```

Deploy or update just the app code:

```powershell
npm ci
npm test
$zip = Join-Path ([System.IO.Path]::GetTempPath()) 'pitlane-foundry-relay.zip'
Compress-Archive -Path package.json,package-lock.json,host.json,index.js,relay.js,devices.js,http.js,foundry.js -DestinationPath $zip -Force
az functionapp deployment source config-zip -g $rg -n $app --src $zip --build-remote true --timeout 300 -o none
az resource show -g $rg -n $app --resource-type Microsoft.Web/sites --query properties.defaultHostName -o tsv
```

Use the `defaultHostName` returned by Azure for the studio's public relay URL. Role assignments can take several minutes to propagate. To check a new deployment, confirm that an unauthenticated admin request is rejected, a public pairing request enters `pending`, and its bearer token cannot call either inference route until approved.

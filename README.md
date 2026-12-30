# CloudVault

## Architecture
    Browser (React) --HTTPS--> CloudFront --> S3 (frontend)
       |  sign in ----------> Cognito
       |  API + JWT --------> Express on EC2 --> DynamoDB
       |  presigned URLs ---> S3 (private files)
    S3 upload event --> Lambda --> DynamoDB
    Public share link --> API Gateway --> Lambda --> presigned URL
    Logs and alarms --> CloudWatch

## Folders
    backend/src/   API (built: auth, upload, list, download, rename, delete, quota)
    infra/         CloudFormation (built: S3, DynamoDB, Cognito, IAM policy)
    scripts/       PowerShell end-to-end test
    lambdas/       planned: share links, upload events, cleanup
    frontend/src/  planned: api/ context/ components/ pages/

## Data model (one table)
| PK | SK | Item |
|---|---|---|
| USER#sub | USAGE | bytes used |
| USER#sub | FILE#id | file metadata |
| USER#sub | FOLDER#id | folder (planned) |
| USER#sub | SHARE#id | share sent (planned, plus an index for received) |

## API (Bearer access token)
POST /api/files, POST /api/files/:id/complete, GET /api/files?cursor=,
GET /api/files/:id/download, PATCH /api/files/:id, DELETE /api/files/:id

## Setup (PowerShell, AWS CLI configured)
    aws cloudformation deploy --template-file infra/template.yaml --stack-name cloudvault --capabilities CAPABILITY_IAM --region ap-south-1
    aws cloudformation describe-stacks --stack-name cloudvault --query "Stacks[0].Outputs" --region ap-south-1
    cd backend
    Copy-Item .env.example .env   # paste the outputs in
    npm install
    npm start

Create a test user (second PowerShell window):

    $env:AWS_REGION = "ap-south-1"
    aws cognito-idp sign-up --client-id <ID> --username you@example.com --password "<password>"
    aws cognito-idp confirm-sign-up --client-id <ID> --username you@example.com --confirmation-code <code>
    .\scripts\test-api.ps1 -ClientId <ID> -Email you@example.com -Password "<password>"

## Known gaps
- Abandoned uploads keep their reserved quota until deleted (needs the cleanup Lambda).
- File type is the browser's claim; no content check or malware scan yet.
- No multipart upload yet (100 MB limit).
- Not yet run against a real AWS account.

## Frontend (second PowerShell window)
    cd frontend
    Copy-Item .env.example .env   # paste USERPOOLID and CLIENTID
    npm install
    npm run dev                   # http://localhost:5173

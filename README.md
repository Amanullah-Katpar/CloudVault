# CloudVault

Cloud file storage and sharing on AWS.

## Architecture
    Browser (React) --HTTPS--> CloudFront --> S3 (frontend)
       |  sign in ----------> Cognito
       |  API + JWT --------> API Gateway --> Lambda (Express) --> DynamoDB
       |  presigned URLs ---> S3 (private files)
    Public share link --> API Gateway --> share Lambda
    S3 upload --> upload-event Lambda    Hourly schedule --> cleanup Lambda

## Deploy (PowerShell, AWS CLI configured)
    .\scripts\deploy.ps1

## Run locally (after deploying)
    cd backend
    Copy-Item .env.example .env   # fill in from the stack outputs
    npm install
    npm start

    cd frontend                   # second window
    Copy-Item .env.example .env   # only if .env does not exist
    npm install
    npm run dev                   # http://localhost:5173

## Test (uses a fake AWS)
    cd backend
    node --test tests/api.test.js

## Not built yet
Dashboard, landing and profile pages, previews, sort and category filters,
sharing with specific users, multipart upload, admin quotas, CloudWatch alarms,
content checks.

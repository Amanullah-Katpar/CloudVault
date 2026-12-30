param(
  [string]$StackName = "cloudvault",
  [string]$Region = "ap-south-1"
)
$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

Write-Host "Checking AWS identity..."
$AccountId = aws sts get-caller-identity --query Account --output text
if (-not $AccountId) { throw "AWS credentials not configured. Run 'aws configure' or 'aws login'." }

$ArtifactBucket = "$StackName-deploy-$AccountId-$Region"
Write-Host "Ensuring deployment bucket $ArtifactBucket exists..."
aws s3 mb "s3://$ArtifactBucket" --region $Region 2>$null | Out-Null

Write-Host "Installing backend dependencies..."
Push-Location backend
npm ci --omit=dev
Pop-Location

Write-Host "Packaging CloudFormation template..."
aws cloudformation package `
  --template-file infra/template.yaml `
  --s3-bucket $ArtifactBucket `
  --output-template-file infra/packaged.yaml `
  --region $Region

Write-Host "Deploying stack $StackName to $Region..."
aws cloudformation deploy `
  --template-file infra/packaged.yaml `
  --stack-name $StackName `
  --capabilities CAPABILITY_IAM `
  --region $Region

Write-Host "Reading stack outputs..."
$OutputsJson = aws cloudformation describe-stacks --stack-name $StackName --query "Stacks[0].Outputs" --region $Region | ConvertFrom-Json
$Out = @{}
foreach ($o in $OutputsJson) { $Out[$o.OutputKey] = $o.OutputValue }

Write-Host "Configuring frontend/.env.production..."
@"
VITE_API_URL=$($Out.APIURL)
VITE_USER_POOL_ID=$($Out.USERPOOLID)
VITE_CLIENT_ID=$($Out.CLIENTID)
"@ | Set-Content -Path "frontend/.env.production" -Encoding UTF8

Write-Host "Building frontend..."
Push-Location frontend
npm ci
npm run build
Pop-Location

Write-Host "Uploading frontend build to s3://$($Out.FRONTENDBUCKET)..."
aws s3 sync frontend/dist "s3://$($Out.FRONTENDBUCKET)" --delete --region $Region

Write-Host "Invalidating CloudFront cache..."
aws cloudfront create-invalidation --distribution-id $Out.DISTRIBUTIONID --paths "/*" | Out-Null

Write-Host ""
Write-Host "CloudVault is LIVE!" -ForegroundColor Green
Write-Host "App URL: $($Out.CLOUDFRONTURL)"
Write-Host "API URL: $($Out.APIURL)"

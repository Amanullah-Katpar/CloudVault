param(
  [string]$StackName = "cloudvault",
  [string]$Region = "ap-south-1"
)
$ErrorActionPreference = "Stop"

function Invoke-Checked {
  param([string]$Label, [scriptblock]$Command)
  Write-Host $Label
  & $Command
  if ($LASTEXITCODE -ne 0) { throw "Failed: $Label (exit code $LASTEXITCODE)" }
}

$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

Write-Host "Checking AWS identity..."
$AccountId = aws sts get-caller-identity --query Account --output text
if ($LASTEXITCODE -ne 0 -or -not $AccountId) {
  throw "AWS credentials not configured. Run 'aws configure' first."
}

$ArtifactBucket = "$StackName-deploy-$AccountId-$Region"
Write-Host "Ensuring deployment bucket $ArtifactBucket exists..."
# A missing bucket is expected on the first run, so do not stop on this error.
$ErrorActionPreference = "Continue"
aws s3api head-bucket --bucket $ArtifactBucket --region $Region 2>&1 | Out-Null
$BucketMissing = $LASTEXITCODE -ne 0
$ErrorActionPreference = "Stop"
if ($BucketMissing) {
  Invoke-Checked "Creating deployment bucket $ArtifactBucket..." {
    aws s3 mb "s3://$ArtifactBucket" --region $Region
  }
}

Push-Location backend
try {
  Invoke-Checked "Installing backend dependencies..." { npm ci --omit=dev }
} finally {
  Pop-Location
}

Invoke-Checked "Packaging CloudFormation template..." {
  aws cloudformation package `
    --template-file infra/template.yaml `
    --s3-bucket $ArtifactBucket `
    --output-template-file infra/packaged.yaml `
    --region $Region
}

Invoke-Checked "Deploying stack $StackName to $Region..." {
  aws cloudformation deploy `
    --template-file infra/packaged.yaml `
    --stack-name $StackName `
    --capabilities CAPABILITY_IAM `
    --region $Region
}

Write-Host "Reading stack outputs..."
$OutputsRaw = aws cloudformation describe-stacks --stack-name $StackName --query "Stacks[0].Outputs" --region $Region
if ($LASTEXITCODE -ne 0) { throw "Failed to read stack outputs" }
$OutputsJson = $OutputsRaw | ConvertFrom-Json
$Out = @{}
foreach ($o in $OutputsJson) { $Out[$o.OutputKey] = $o.OutputValue }

Write-Host "Writing frontend/.env.production (UTF-8 without BOM)..."
$EnvContent = "VITE_API_URL=$($Out.APIURL)`nVITE_USER_POOL_ID=$($Out.USERPOOLID)`nVITE_CLIENT_ID=$($Out.CLIENTID)`n"
$Utf8NoBom = New-Object System.Text.UTF8Encoding $false
[System.IO.File]::WriteAllText((Join-Path $Root "frontend\.env.production"), $EnvContent, $Utf8NoBom)

Push-Location frontend
try {
  Invoke-Checked "Installing frontend dependencies..." { npm ci }
  Invoke-Checked "Building frontend..." { npm run build }
} finally {
  Pop-Location
}

Invoke-Checked "Uploading frontend build to s3://$($Out.FRONTENDBUCKET)..." {
  aws s3 sync frontend/dist "s3://$($Out.FRONTENDBUCKET)" --delete --region $Region
}

Invoke-Checked "Invalidating CloudFront cache..." {
  aws cloudfront create-invalidation --distribution-id $Out.DISTRIBUTIONID --paths "/*" | Out-Null
}

Write-Host ""
Write-Host "CloudVault is LIVE!" -ForegroundColor Green
Write-Host "App URL: $($Out.CLOUDFRONTURL)"
Write-Host "API URL: $($Out.APIURL)"

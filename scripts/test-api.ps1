# Needs PowerShell 7. Run while the API is running.
param([Parameter(Mandatory)]$ClientId, [Parameter(Mandatory)]$Email, [Parameter(Mandatory)]$Password)
$ErrorActionPreference = 'Stop'
$token = aws cognito-idp initiate-auth --auth-flow USER_PASSWORD_AUTH --client-id $ClientId --auth-parameters "USERNAME=$Email,PASSWORD=$Password" --query AuthenticationResult.AccessToken --output text
$h = @{ Authorization = "Bearer $token" }
$api = 'http://localhost:4000/api/files'
Set-Content test.txt 'hello cloudvault'
$item = Get-Item test.txt
$body = @{ name = $item.Name; size = $item.Length; type = 'text/plain' } | ConvertTo-Json
$r = Invoke-RestMethod $api -Method Post -Headers $h -Body $body -ContentType 'application/json'
$form = [ordered]@{}
$r.upload.fields.PSObject.Properties | ForEach-Object { $form[$_.Name] = $_.Value }
$form['file'] = $item
Invoke-RestMethod $r.upload.url -Method Post -Form $form
Invoke-RestMethod "$api/$($r.id)/complete" -Method Post -Headers $h
(Invoke-RestMethod $api -Headers $h).files | Format-Table
(Invoke-RestMethod "$api/$($r.id)/download" -Headers $h).url

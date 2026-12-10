$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
if (-not (Test-Path -LiteralPath '.env')) {
    $password = [Guid]::NewGuid().ToString('N')
    $adminPassword = [Guid]::NewGuid().ToString('N').Substring(0, 16)
    $bytes = New-Object byte[] 32
    $generator = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $generator.GetBytes($bytes) } finally { $generator.Dispose() }
    @(
        'APP_NAME=vigDict'
        'APP_ENV=local'
        'APP_URL=http://127.0.0.1:8471'
        'APP_DEBUG=false'
        "APP_KEY=base64:$([Convert]::ToBase64String($bytes))"
        'DB_CONNECTION=postgres'
        "POSTGRES_PASSWORD=$password"
        "DATABASE_URL=postgres://vigdict:${password}@127.0.0.1:25432/vigdict"
        'CACHE_STORE=redis'
        'CACHE_PREFIX=vigdict:'
        'REDIS_URL=redis://127.0.0.1:26379'
        "ADMIN_PASSWORD=$adminPassword"
    ) | Set-Content -LiteralPath '.env' -Encoding ascii
}
docker compose up -d --wait
exit $LASTEXITCODE

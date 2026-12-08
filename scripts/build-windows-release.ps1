$ErrorActionPreference = 'Stop'

Push-Location (Split-Path -Parent $PSScriptRoot)
try {
    if (!$env:TAURI_SIGNING_PRIVATE_KEY) {
        $env:TAURI_SIGNING_PRIVATE_KEY = Join-Path $env:LOCALAPPDATA 'VSMOV\Signing\updater.key'
        if (!(Test-Path -LiteralPath $env:TAURI_SIGNING_PRIVATE_KEY -PathType Leaf)) {
            throw 'Set TAURI_SIGNING_PRIVATE_KEY to the existing VSMOV release key.'
        }
    }

    $config = Get-Content -Raw -LiteralPath 'src-tauri/tauri.conf.json' | ConvertFrom-Json
    $version = $config.version
    $endpoint = $config.plugins.updater.endpoints[0]
    $suffix = '/latest/download/latest.json'
    if (!$endpoint.EndsWith($suffix)) {
        throw 'The updater endpoint must use the GitHub Releases latest.json URL.'
    }
    $releasesUrl = $endpoint.Substring(0, $endpoint.Length - $suffix.Length)

    npm.cmd run tauri build -- --config src-tauri/tauri.release.conf.json
    if ($LASTEXITCODE -ne 0) {
        throw 'Tauri could not build the signed installer.'
    }

    $bundle = Resolve-Path -LiteralPath 'src-tauri/target/release/bundle/nsis'
    $installer = "VSMOV_${version}_x64-setup.exe"
    $installerPath = Join-Path $bundle.Path $installer
    if (!(Test-Path -LiteralPath $installerPath -PathType Leaf)) {
        throw "The x64 installer is missing: $installerPath"
    }
    $signature = (Get-Content -Raw -LiteralPath "${installerPath}.sig").Trim()
    $signatureText = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($signature))
    if ($signatureText -notmatch "(?m)^trusted comment: .*\bversion:$([regex]::Escape($version))(?:\s|$)") {
        throw "The updater signature does not contain version $version."
    }

    $manifest = @{
        version = $version
        platforms = @{
            'windows-x86_64' = @{
                url = "$releasesUrl/download/v$version/$installer"
                signature = $signature
            }
        }
    } | ConvertTo-Json -Depth 4
    [IO.File]::WriteAllText((Join-Path $bundle.Path 'latest.json'), $manifest)
    Write-Output "Release v$version is ready in $bundle. Upload $installer, $installer.sig and latest.json together."
}
finally {
    Pop-Location
}

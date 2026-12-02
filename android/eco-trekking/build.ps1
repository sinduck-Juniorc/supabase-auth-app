param(
    [Parameter(Mandatory)][string]$Sdk,
    [Parameter(Mandatory)][string]$Jdk,
    [ValidateSet('prod','staging')][string]$Environment = 'prod',
    [string]$Output = "$PSScriptRoot/build",
    [string]$MapsKeyFile = "",
    [string]$SupabaseConfigFile = ""
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$Sdk = (Resolve-Path -LiteralPath $Sdk).Path
$Jdk = (Resolve-Path -LiteralPath $Jdk).Path
$tools = Join-Path $Sdk 'build-tools/35.0.0'
$platform = Join-Path $Sdk 'platforms/android-35/android.jar'
$env:JAVA_HOME = $Jdk
$build = [IO.Path]::GetFullPath($Output)
[IO.Directory]::CreateDirectory($build) | Out-Null
$work = Join-Path $build ('work-' + [guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($work) | Out-Null
$classes = [IO.Directory]::CreateDirectory((Join-Path $work 'classes')).FullName
$dex = [IO.Directory]::CreateDirectory((Join-Path $work 'dex')).FullName
$stagedAssets = [IO.Directory]::CreateDirectory((Join-Path $work 'assets')).FullName
$unsigned = Join-Path $work 'unsigned.apk'
$aligned = Join-Path $work 'aligned.apk'
$signed = Join-Path $work 'signed.apk'
$key = Join-Path $build 'eco-trekking-debug.keystore'
$manifest = [xml][IO.File]::ReadAllText((Join-Path $PSScriptRoot 'AndroidManifest.xml'))
$version = $manifest.DocumentElement.GetAttribute('versionName', 'http://schemas.android.com/apk/res/android')
$apkName = if ($Environment -eq 'staging') { "EcoTrekking-TEST-$version.apk" } else { "EcoTrekking-$version.apk" }
$apk = Join-Path $build $apkName

function Run([string]$executable, [string[]]$arguments) {
    & $executable @arguments
    if ($LASTEXITCODE -ne 0) { throw "Build failed: $([IO.Path]::GetFileName($executable))" }
}

try {
    Copy-Item -Path "$PSScriptRoot/assets/*" -Destination $stagedAssets -Recurse -Force

    $keyCandidates = @(@($MapsKeyFile, $env:ECO_MAPS_API_KEY_FILE, "$HOME/Desktop/api key 매우 즁요/구글 지도 api 키.txt") |
        Where-Object { $_ -and (Test-Path -LiteralPath $_) })
    if ($keyCandidates.Count -gt 0) {
        $resolvedKeyFile = (Resolve-Path -LiteralPath $keyCandidates[0]).Path
        $rawKeyText = [IO.File]::ReadAllText($resolvedKeyFile, [Text.Encoding]::UTF8)
        $m = [regex]::Match($rawKeyText, 'AIza[0-9A-Za-z\-_]+')
        if ($m.Success) {
            [IO.File]::WriteAllText((Join-Path $stagedAssets 'gmap-key.txt'), $m.Value, [Text.UTF8Encoding]::new($false))
            Write-Output 'Packaged local Maps Static API key into transient APK assets (untracked).'
        }
    } else {
        Write-Warning 'No local Maps API key file found; APK will run in offline watercolor fallback mode.'
    }

    $defaultSbPath = if ($Environment -eq 'staging') {
        "$HOME/Desktop/api key 매우 즁요/supabase-config-staging.json"
    } else {
        "$HOME/Desktop/api key 매우 즁요/supabase-config.json"
    }
    $sbCandidates = @(@($SupabaseConfigFile, $env:ECO_SUPABASE_CONFIG_FILE, $defaultSbPath) |
        Where-Object { $_ -and (Test-Path -LiteralPath $_) })
    if ($sbCandidates.Count -gt 0) {
        $resolvedSbFile = (Resolve-Path -LiteralPath $sbCandidates[0]).Path
        Copy-Item -LiteralPath $resolvedSbFile -Destination (Join-Path $stagedAssets 'supabase-config.json') -Force
        Write-Output "Packaged local Supabase ($Environment) cloud config into transient APK assets (untracked)."
    } else {
        Write-Warning "No local Supabase ($Environment) config found; APK will run in local-only storage mode."
    }

    $manifestToLink = Join-Path $work 'AndroidManifest.xml'
    $rawManifest = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'AndroidManifest.xml'), [Text.Encoding]::UTF8)
    if ($Environment -eq 'staging') {
        $rawManifest = $rawManifest.Replace('package="org.zetamesh.gnss.v3"', 'package="org.zetamesh.gnss.v3.staging"')
        $rawManifest = $rawManifest.Replace('android:label="에코 트레킹"', 'android:label="에코 트레킹 TEST"')
    }
    [IO.File]::WriteAllText($manifestToLink, $rawManifest, [Text.UTF8Encoding]::new($false))

    $sources = @(Get-ChildItem -LiteralPath "$PSScriptRoot/src" -Filter '*.java' -File -Recurse | ForEach-Object FullName)
    Run "$Jdk/bin/javac.exe" (@('-encoding','UTF-8','-source','8','-target','8','-bootclasspath',
        "$tools/core-lambda-stubs.jar;$platform",'-d',$classes) + $sources)
    $compiled = @(Get-ChildItem -LiteralPath $classes -Filter '*.class' -File -Recurse | ForEach-Object FullName)
    Run "$tools/d8.bat" (@('--lib',$platform,'--min-api','30','--output',$dex) + $compiled)
    Run "$tools/aapt2.exe" @('link','-I',$platform,'--manifest',$manifestToLink,
        '-A',$stagedAssets,'-o',$unsigned)
    $zip = [IO.Compression.ZipFile]::Open($unsigned, [IO.Compression.ZipArchiveMode]::Update)
    try {
        foreach ($file in Get-ChildItem -LiteralPath $dex -Filter '*.dex' -File) {
            [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $file.FullName, $file.Name) | Out-Null
        }
    } finally { $zip.Dispose() }
    Run "$tools/zipalign.exe" @('-f','-P','16','4',$unsigned,$aligned)

    if (!(Test-Path -LiteralPath $key)) {
        foreach ($backupKey in @('C:/user kim/keystore-backup/eco-trekking-debug.keystore', "$HOME/keystore-backup/eco-trekking-debug.keystore")) {
            if (Test-Path -LiteralPath $backupKey) {
                Copy-Item -LiteralPath $backupKey -Destination $key -Force
                break
            }
        }
    }
    if (!(Test-Path -LiteralPath $key)) {
        Run "$Jdk/bin/keytool.exe" @('-genkeypair','-keystore',$key,'-storepass','android','-keypass','android',
            '-alias','androiddebugkey','-dname','CN=Eco Trekking Development','-keyalg','RSA','-keysize','2048','-validity','3650')
    }

    Run "$tools/apksigner.bat" @('sign','--ks',$key,'--ks-key-alias','androiddebugkey',
        '--ks-pass','pass:android','--key-pass','pass:android','--out',$signed,$aligned)
    Run "$tools/apksigner.bat" @('verify','--print-certs',$signed)
    Run "$tools/zipalign.exe" @('-c','-P','16','4',$signed)
    Copy-Item -LiteralPath $signed -Destination $apk -Force
    Get-FileHash -LiteralPath $apk
} finally {
    if (Test-Path -LiteralPath $work) {
        $resolved = (Resolve-Path -LiteralPath $work).Path
        if ([IO.Path]::GetDirectoryName($resolved) -eq $build -and
            [IO.Path]::GetFileName($resolved) -match '^work-[a-f0-9]{32}$') {
            Remove-Item -LiteralPath $resolved -Recurse -Force
        }
    }
}

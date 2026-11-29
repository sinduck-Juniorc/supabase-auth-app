param(
    [Parameter(Mandatory)][string]$Sdk,
    [Parameter(Mandatory)][string]$Jdk,
    [string]$Output = "$PSScriptRoot/build"
)
$ErrorActionPreference = 'Stop'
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
$unsigned = Join-Path $work 'unsigned.apk'
$aligned = Join-Path $work 'aligned.apk'
$signed = Join-Path $work 'signed.apk'
$key = Join-Path $build 'eco-trekking-debug.keystore'
$apk = Join-Path $build 'EcoTrekking-0.1.0.apk'

function Run([string]$executable, [string[]]$arguments) {
    & $executable @arguments
    if ($LASTEXITCODE -ne 0) { throw "Build failed: $([IO.Path]::GetFileName($executable))" }
}

try {
    $sources = @(Get-ChildItem -LiteralPath "$PSScriptRoot/src" -Filter '*.java' -File -Recurse | ForEach-Object FullName)
    Run "$Jdk/bin/javac.exe" (@('-encoding','UTF-8','-source','8','-target','8','-bootclasspath',
        "$tools/core-lambda-stubs.jar;$platform",'-d',$classes) + $sources)
    $compiled = @(Get-ChildItem -LiteralPath $classes -Filter '*.class' -File -Recurse | ForEach-Object FullName)
    Run "$tools/d8.bat" (@('--lib',$platform,'--min-api','30','--output',$dex) + $compiled)
    Run "$tools/aapt2.exe" @('link','-I',$platform,'--manifest',"$PSScriptRoot/AndroidManifest.xml",
        '-A',"$PSScriptRoot/assets",'-o',$unsigned)
    $zip = [IO.Compression.ZipFile]::Open($unsigned, [IO.Compression.ZipArchiveMode]::Update)
    try {
        foreach ($file in Get-ChildItem -LiteralPath $dex -Filter '*.dex' -File) {
            [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $file.FullName, $file.Name) | Out-Null
        }
    } finally { $zip.Dispose() }
    Run "$tools/zipalign.exe" @('-f','-P','16','4',$unsigned,$aligned)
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
    $resolved = (Resolve-Path -LiteralPath $work).Path
    if ([IO.Path]::GetDirectoryName($resolved) -eq $build -and
        [IO.Path]::GetFileName($resolved) -match '^work-[a-f0-9]{32}$') {
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}

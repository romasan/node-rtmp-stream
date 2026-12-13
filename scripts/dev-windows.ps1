$ErrorActionPreference = 'Stop'

Push-Location (Join-Path $PSScriptRoot '..')
try {
    $gitBash = Join-Path $env:ProgramFiles 'Git\bin\bash.exe'
    if (-not (Test-Path -LiteralPath $gitBash -PathType Leaf)) {
        throw "Git Bash was not found at $gitBash."
    }

    $cargoBin = Join-Path $env:USERPROFILE '.cargo\bin'
    $tools = Join-Path $env:LOCALAPPDATA 'PixelBattle'
    $winlibs = Join-Path $tools 'winlibs\mingw64\bin'
    $toolBin = Join-Path $tools 'tools'
    $env:Path = "$cargoBin;$winlibs;$toolBin;$env:Path"

    $rustRoot = rustc.exe --print sysroot
    if ($LASTEXITCODE -ne 0) {
        exit $LASTEXITCODE
    }
    $mingw = Join-Path $rustRoot 'lib\rustlib\x86_64-pc-windows-gnu\bin\self-contained'
    if (Test-Path -LiteralPath $mingw -PathType Container) {
        $env:Path = "$env:Path;$mingw"
    }

    if (-not (Get-Command trunk.exe -ErrorAction SilentlyContinue)) {
        throw "Trunk was not found on PATH or in $toolBin."
    }

    $env:npm_config_script_shell = $gitBash
    $env:NODE_OPTIONS = ("$env:NODE_OPTIONS --dns-result-order=ipv4first").Trim()
    npm.cmd run dev
    exit $LASTEXITCODE
}
finally {
    Pop-Location
}

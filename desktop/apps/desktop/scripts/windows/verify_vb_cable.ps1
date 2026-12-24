param(
    [Parameter(Mandatory = $true)][string]$Directory,
    [switch]$Stage,
    [string]$PortableArchive
)

$ErrorActionPreference = 'Stop'
$resources = Join-Path $PSScriptRoot '..\..\resources\windows'
$name = 'VBCABLE_Driver_Pack46.zip'
$bundle = Join-Path $Directory $name
$source = Join-Path $resources $name
$script = [IO.File]::ReadAllText((Join-Path $resources 'install_vb_cable.ps1'))
# Use the same digest the elevated installer enforces on its private copy.
$pin = [regex]::Match($script, "Get-FileHash\s+-LiteralPath\s+[$]zip\s+-Algorithm\s+SHA256\)\.Hash\s+-ne\s+'([a-fA-F0-9]{64})'")
if (!$pin.Success) { throw 'Missing VB-CABLE installer checksum' }
$expected = $pin.Groups[1].Value

if ($Stage) {
    if ((Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash -ne $expected) {
        throw "Invalid source VB-CABLE package: $source"
    }
    # An incremental xmake build can skip the post-build copy.
    Copy-Item -LiteralPath $source -Destination $bundle -Force
}
if ((Get-FileHash -LiteralPath $bundle -Algorithm SHA256).Hash -ne $expected) {
    throw "Wrong or damaged VB-CABLE package: $bundle"
}

# Both Windows RC variants embed the ASCII installer verbatim. Check for a
# stale resource without launching Odesk, PowerShell setup or a driver.
$exe = [IO.File]::OpenRead((Join-Path $Directory 'Odesk.exe'))
try {
    $buffer = [byte[]]::new(262144)
    $tail = ''
    $found = $false
    while (($count = $exe.Read($buffer, 0, $buffer.Length)) -gt 0) {
        $block = $tail + [Text.Encoding]::ASCII.GetString($buffer, 0, $count)
        if ($block.Contains($script)) { $found = $true; break }
        $tail = $block.Substring([Math]::Max(0, $block.Length - $script.Length + 1))
    }
    if (!$found) { throw 'Odesk.exe has a missing or stale VB-CABLE installation script' }
} finally {
    $exe.Dispose()
}

if ($PortableArchive) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::OpenRead($PortableArchive)
    try {
        $entries = @($zip.Entries | Where-Object { $_.FullName -eq $name })
        $executables = @($zip.Entries | Where-Object { $_.FullName -eq 'Odesk.exe' })
        if ($entries.Count -ne 1 -or $executables.Count -ne 1) {
            throw 'Portable archive must contain both Odesk.exe and one VB-CABLE ZIP at its root'
        }
        $stream = $entries[0].Open()
        try {
            if ((Get-FileHash -InputStream $stream -Algorithm SHA256).Hash -ne $expected) {
                throw 'Corrupt VB-CABLE ZIP in portable archive'
            }
        } finally {
            $stream.Dispose()
        }
    } finally {
        $zip.Dispose()
    }
}
Write-Host 'VB-CABLE package and embedded installer verified'

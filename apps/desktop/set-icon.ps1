param([Parameter(Mandatory)][string]$Executable, [Parameter(Mandatory)][string]$Icon)
$ErrorActionPreference = 'Stop'
# Electron 45.8.2 x64 的主图标为 RT_GROUP_ICON 1，语言 1033。ICO 目录中的文件偏移改为 RT_ICON 编号。
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class IconResources {
    [DllImport("kernel32", CharSet=CharSet.Unicode, SetLastError=true)]
    public static extern IntPtr BeginUpdateResource(string name, bool deleteExisting);
    [DllImport("kernel32", CharSet=CharSet.Unicode, SetLastError=true)]
    public static extern bool UpdateResource(IntPtr handle, IntPtr type, IntPtr name, ushort language, byte[] data, uint length);
    [DllImport("kernel32", CharSet=CharSet.Unicode, SetLastError=true)]
    public static extern bool EndUpdateResource(IntPtr handle, bool discard);
}
"@
$ico = [IO.File]::ReadAllBytes($Icon)
$count = [BitConverter]::ToUInt16($ico, 4)
if ([BitConverter]::ToUInt32($ico, 0) -ne 65536 -or !$count) { throw 'Invalid ICO' }
$group = [byte[]]::new(6 + 14 * $count)
[Array]::Copy($ico, $group, 6)
$handle = [IconResources]::BeginUpdateResource($Executable, $false)
if (!$handle.ToInt64()) { throw [ComponentModel.Win32Exception]::new() }
$discard = $true
try {
    for ($i = 0; $i -lt $count; $i++) {
        $entry = 6 + $i * 16
        $id = $i + 1
        $size = [BitConverter]::ToUInt32($ico, $entry + 8)
        $offset = [BitConverter]::ToUInt32($ico, $entry + 12)
        $bytes = [byte[]]::new($size)
        [Array]::Copy($ico, $offset, $bytes, 0, $size)
        [Array]::Copy($ico, $entry, $group, (6 + $i * 14), 12)
        [Array]::Copy([BitConverter]::GetBytes([uint16]$id), 0, $group, (18 + $i * 14), 2)
        if (![IconResources]::UpdateResource($handle, [IntPtr]3, [IntPtr]$id, 1033, $bytes, $size)) {
            throw [ComponentModel.Win32Exception]::new()
        }
    }
    if (![IconResources]::UpdateResource($handle, [IntPtr]14, [IntPtr]1, 1033, $group, $group.Length)) {
        throw [ComponentModel.Win32Exception]::new()
    }
    $discard = $false
} finally {
    if (![IconResources]::EndUpdateResource($handle, $discard)) { throw [ComponentModel.Win32Exception]::new() }
}

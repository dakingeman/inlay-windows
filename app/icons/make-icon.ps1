param([string]$out)
# Inlay's icon (Android ic_launcher: 3×3 keys, a space bar, the middle key lit) as a Windows .ico, PNG inside, one picture per size Windows asks for.
Add-Type -AssemblyName System.Drawing
function RR($g, $brush, $x, $y, $w, $h, $r) {
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath; $d = 2 * $r
  $p.AddArc($x, $y, $d, $d, 180, 90); $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90); $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90); $p.CloseFigure()
  $g.FillPath($brush, $p); $p.Dispose()
}
$sizes = 16, 20, 24, 28, 32, 40, 48, 56, 64, 72, 80, 96, 128, 256 # Windows at 100 to 300 %
$pngs = foreach ($n in $sizes) {
  $b = New-Object System.Drawing.Bitmap $n, $n; $g = [System.Drawing.Graphics]::FromImage($b)
  $g.SmoothingMode = 'AntiAlias'; $g.Clear([System.Drawing.Color]::Transparent)
  RR $g (New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 0x0B, 0x0B, 0x0E))) 0 0 $n $n ($n * 0.22)
  # Android's 108 grid, keys from 30.25 to 77.75: shown from 22 to 86 so the symbol fills about three quarters.
  $k = $n / 64.0; $o = 22.0
  $ink = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 0xF2, 0xF3, 0xF5))
  $lit = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 0x72, 0xD6, 0xE8))
  foreach ($row in 0, 1) { foreach ($col in 0, 1, 2) {
    $x = 30.25 + 17.25 * $col; $y = 31.5 + 17.25 * $row
    RR $g ($(if ($row -eq 1 -and $col -eq 1) { $lit } else { $ink })) (($x - $o) * $k) (($y - $o) * $k) (13 * $k) (13 * $k) (3.8 * $k)
  } }
  RR $g $ink ((30.25 - $o) * $k) ((66 - $o) * $k) (47.5 * $k) (9.5 * $k) (3.8 * $k)
  $m = New-Object System.IO.MemoryStream; $b.Save($m, [System.Drawing.Imaging.ImageFormat]::Png); $g.Dispose(); $b.Dispose()
  , $m.ToArray()
}
$f = New-Object System.IO.MemoryStream; $w = New-Object System.IO.BinaryWriter $f
$w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]$sizes.Count)
$at = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $n = $sizes[$i] % 256
  $w.Write([byte]$n); $w.Write([byte]$n); $w.Write([byte]0); $w.Write([byte]0)
  $w.Write([uint16]1); $w.Write([uint16]32); $w.Write([uint32]$pngs[$i].Length); $w.Write([uint32]$at); $at += $pngs[$i].Length
}
foreach ($p in $pngs) { $w.Write($p) }
[System.IO.File]::WriteAllBytes($out, $f.ToArray())
# a preview of the 256 one
[System.IO.File]::WriteAllBytes("$out.preview.png", $pngs[-1])

# Local preview server: powershell -ExecutionPolicy Bypass -File tools/serve.ps1
param([int]$Port = 8080)
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$types = @{ '.html' = 'text/html; charset=utf-8'; '.css' = 'text/css; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8' }
$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:$Port/")
$listener.Start()
Write-Host "PlowSignal running at http://localhost:$Port/"
try {
  while ($listener.IsListening) {
    $ctx = $listener.GetContext(); $res = $ctx.Response
    try {
      $path = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath).TrimStart('/')
      if ($path -eq '' -or $path.EndsWith('/')) { $path += 'index.html' }
      $file = [IO.Path]::GetFullPath((Join-Path $root $path))
      $type = $types[[IO.Path]::GetExtension($file)]
      # Only site file types inside this folder are served.
      if ($type -and $file.StartsWith($root + [IO.Path]::DirectorySeparatorChar) -and [IO.File]::Exists($file)) {
        $bytes = [IO.File]::ReadAllBytes($file); $res.ContentType = $type
        $res.Headers.Add('Cache-Control', 'no-store'); $res.OutputStream.Write($bytes, 0, $bytes.Length)
      } else { $res.StatusCode = 404 }
    } catch { Write-Host $_ } finally { try { $res.Close() } catch { } }
  }
} finally { $listener.Close() }

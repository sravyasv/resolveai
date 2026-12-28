# Called by the existing database launcher. Never pass API keys as arguments.
$ErrorActionPreference = 'Stop'
if ($env:CI -or $env:NODE_ENV -ne 'development' -or !$env:TEST_DATABASE_URL) {
  throw 'Use the local development launcher.'
}
$env:DATABASE_URL = $env:TEST_DATABASE_URL
Remove-Item Env:GEMINI_API_KEY, Env:GROQ_API_KEY, Env:NODE_DEBUG, Env:NODE_DEBUG_NATIVE, Env:DEBUG -ErrorAction SilentlyContinue
Write-Host 'Only proceed with unbilled free accounts. Two synthetic requests maximum.'
Write-Host 'Gemini: gemini-3.1-flash-lite   Groq: openai/gpt-oss-20b'
Write-Host 'Close this window or press Ctrl+C to cancel. Enter the keys only at the masked prompts.'
$gemini = $null
$groq = $null
try {
  $gemini = Read-Host 'Gemini API key' -AsSecureString
  if (!$gemini.Length) { throw 'No Gemini key. Cancelled.' }
  $groq = Read-Host 'Groq API key' -AsSecureString
  if (!$groq.Length) { throw 'No Groq key. Cancelled.' }
  $env:GEMINI_API_KEY = [System.Net.NetworkCredential]::new('', $gemini).Password
  $env:GROQ_API_KEY = [System.Net.NetworkCredential]::new('', $groq).Password
  node.exe scripts/verify-ai.mjs --live
  $result = $LASTEXITCODE
} finally {
  Remove-Item Env:GEMINI_API_KEY, Env:GROQ_API_KEY -ErrorAction SilentlyContinue
  if ($gemini) { $gemini.Dispose() }
  if ($groq) { $groq.Dispose() }
}
exit $result

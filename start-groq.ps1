$ErrorActionPreference = 'Stop'
$taskSecret = Read-Host 'Enter your Groq API key' -AsSecureString
$taskPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($taskSecret)
$taskPreviousKey = $env:GROQ_API_KEY
$taskExitCode = 0

try {
  $env:GROQ_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($taskPointer)
  if ([string]::IsNullOrWhiteSpace($env:GROQ_API_KEY)) { throw 'A Groq API key is required.' }
  Push-Location $PSScriptRoot
  try {
    npm run dev
    $taskExitCode = $LASTEXITCODE
  } finally {
    Pop-Location
  }
} finally {
  if ($null -eq $taskPreviousKey) { Remove-Item Env:GROQ_API_KEY -ErrorAction SilentlyContinue }
  else { $env:GROQ_API_KEY = $taskPreviousKey }
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($taskPointer)
  $taskSecret.Dispose()
}

exit $taskExitCode

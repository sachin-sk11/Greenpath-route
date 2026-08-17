# Starts OSRM (Docker), the graph-only FastAPI service, Express, and frontend in separate windows.
# Run from the project root: .\start-all.ps1

Write-Host "Starting OSRM..."
Start-Process powershell -ArgumentList "-NoExit", "-Command", "docker run --rm -t -p 5000:5000 -v `"C:\Users\Sachin\osrm-bengaluru:/data`" ghcr.io/project-osrm/osrm-backend:v26.4.0 osrm-routed --algorithm mld /data/bengaluru.osrm"

Write-Host "Starting Python graph service..."
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$PSScriptRoot\python-graph-service'; .\venv\Scripts\Activate.ps1; uvicorn main:app --reload --port 8001"

Write-Host "Starting Express API..."
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$PSScriptRoot\express-backend'; npm.cmd start"

Write-Host "Starting frontend..."
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$PSScriptRoot\frontend'; python -m http.server 5500"

Write-Host "All four started in separate windows."

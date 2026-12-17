# Paso 5: abre el puerto del sistema (TCP 3501) en el firewall de este servidor, para redes internas.
#   -RedesExtra  otros rangos permitidos, ej: -RedesExtra 100.64.0.0/10
#   -Quitar      elimina la regla
param([string[]]$RedesExtra, [switch]$Quitar)
. "$PSScriptRoot\comun.ps1"
# Crea la regla de entrada TCP solo para redes privadas (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16 y las extra indicadas). Nunca abre a internet.
try {
    Exigir-Administrador
    Exigir-MismaCarpeta
    Paso 'Firewall de Windows'
    Get-NetFirewallRule -DisplayName $ReglaFirewall -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    if ($Quitar) { Bien 'Regla eliminada'; exit 0 }
    $puerto = Puerto-Sistema
    $redes = @('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16') + @($RedesExtra | ForEach-Object { $_ -split ',' } | Where-Object { $_ })
    New-NetFirewallRule -DisplayName $ReglaFirewall -Direction Inbound -Action Allow -Protocol TCP -LocalPort $puerto -RemoteAddress $redes -Profile Any | Out-Null
    Bien "Puerto $puerto abierto para: $($redes -join ', ')"
    Aviso 'La comunicacion entre VLAN se permite en su router o firewall de red.'
    exit 0
} catch { Mal $_.Exception.Message; exit 1 }

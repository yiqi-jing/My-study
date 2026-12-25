<#
.SYNOPSIS
  LogDet 实时大屏 · 一键启动（Windows 宿主机 + node1 三节点集群）
.DESCRIPTION
  双击仓库根目录的 start_live_dashboard.bat，或：
    powershell -NoProfile -ExecutionPolicy Bypass -File 02_可执行代码\deploy\scripts\start_live_dashboard.ps1
  依赖：能免密 ssh node1；集群的 HDFS/YARN/Kafka/MySQL 已在 node1 上运行。
  本脚本可重复执行（检测已有进程/服务，不会重复启动）。
#>
[CmdletBinding()]
param(
    [string]$HdfsBase = 'hdfs://node1:9000/app/logdet/demo_20261225',
    [string]$Node1 = 'node1',
    [string]$Node1Ip = '192.168.88.151',
    [string]$KafkaBootstrap = '192.168.88.151:9092',
    [int]$ApiPort = 8766,
    [int]$WebPort = 8765,
    [switch]$NoBrowser,
    [switch]$NoTraffic
)

$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$deploy = Split-Path -Parent $here
$code = Split-Path -Parent $deploy
$web = Join-Path $code 'web'
$webServer = Join-Path $here 'live_web_server.py'
$hostVenv = Join-Path $deploy 'host\venv\Scripts\python.exe'
$hostLogs = Join-Path $deploy 'host\logs'
$siteDir = Join-Path $deploy 'site'
$nginxDir = Join-Path $deploy 'host\nginx-1.30.9'
$nginxExe = Join-Path $nginxDir 'nginx.exe'
$apiBase = 'http://' + $Node1Ip + ':' + $ApiPort
$apiHealth = $apiBase + '/api/live/health'
$webBase = 'http://127.0.0.1:' + $WebPort
$dashboardUrl = $webBase + '/live.html?theme=dark&api=' + [System.Uri]::EscapeDataString($apiBase)

function Write-Step([string]$t) { Write-Host ''; Write-Host ('== ' + $t + ' ==') -ForegroundColor Cyan }
function Write-Ok([string]$t) { Write-Host ('  [OK] ' + $t) -ForegroundColor Green }
function Write-Note([string]$t) { Write-Host ('  [..] ' + $t) -ForegroundColor Yellow }

function Test-PortOpen([int]$port) {
    $c = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    return [bool]$c
}
function Test-Url([string]$u) {
    try { $r = Invoke-WebRequest -Uri $u -UseBasicParsing -TimeoutSec 4; return ($r.StatusCode -ge 200 -and $r.StatusCode -lt 400) }
    catch { return $false }
}
function Invoke-Ssh([string]$cmd) {
    $out = & ssh -o BatchMode=yes -o ConnectTimeout=10 $Node1 $cmd 2>&1 | Out-String
    return @{ Code = $LASTEXITCODE; Out = $out }
}
function Copy-ToNode([string]$localPath, [string]$remoteDir) {
    & scp -q -o BatchMode=yes $localPath ($Node1 + ':' + $remoteDir) 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) { throw ('scp 失败: ' + $localPath) }
}
function Get-HostProc([string]$needle) {
    return @(Get-CimInstance Win32_Process -Filter "Name = 'python.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($needle) })
}
function Get-RemoteProcCount([string]$word) {
    $r = Invoke-Ssh ('ps -eo args | grep /export/server/venv-logdet/bin/python | grep ' + $word + ' | grep -v grep | wc -l')
    $s = ($r.Out -replace '\s', '')
    if ($s -match '^\d+$') { return [int]$s }
    return 0
}
function Ensure-HostService {
    param([string]$Name, [string]$Url, [int]$Port)
    if (Test-PortOpen $Port) { Write-Ok ($Name + ' 已在运行 (' + $Port + ')'); return $true }
    return $false
}

try {
    Write-Host ''
    Write-Host '  LogDet 实时大屏 · 一键启动' -ForegroundColor White
    Write-Host '  靶站日志 → Kafka → Spark → MySQL → 实时大屏（无前端模拟数据）' -ForegroundColor DarkGray

    # ------------------------------------------------------------ 0. SSH
    Write-Step '0/6 检查 node1 SSH'
    $r = Invoke-Ssh 'echo NODE1_OK'
    if ($r.Code -ne 0 -or $r.Out -notmatch 'NODE1_OK') { throw '无法 SSH 到 node1（请确认 C:\Users\<you>\.ssh\config 配置了 node1 且可免密）' }
    Write-Ok ('ssh ' + $Node1 + ' 可用')

    New-Item -ItemType Directory -Force -Path $hostLogs, (Join-Path $hostLogs 'app'), (Join-Path $hostLogs 'nginx'), (Join-Path $hostLogs 'truth') | Out-Null

    # ------------------------------------------------------------ 1. 同步脚本
    Write-Step '1/6 同步实时大屏所需脚本到 node1'
    $scripts = @('live_dashboard_api.py', 'live_chain_updater.py', 'chains_to_mysql.py', 'groundtruth_to_mysql.py', 'alerts_to_mysql.py')
    foreach ($s in $scripts) { Copy-ToNode (Join-Path $here $s) '/export/logdet/deploy/scripts/' }
    $jobsDir = Join-Path $code 'spark_jobs'
    $jobCount = 0
    foreach ($f in Get-ChildItem -LiteralPath $jobsDir -Filter *.py -File) { Copy-ToNode $f.FullName '/export/logdet/spark_jobs/'; $jobCount++ }
    Copy-ToNode (Join-Path $deploy 'cluster\submit.sh') '/export/logdet/deploy/cluster/'
    Write-Ok ('已同步 ' + $scripts.Count + ' 个 deploy 脚本 + ' + $jobCount + ' 个 spark_jobs + submit.sh')

    # ------------------------------------------------------------ 2. 基础数据
    Write-Step '2/6 确保链/真值基础数据（幂等）'
    $rc = Invoke-Ssh 'test -f /export/logdet/chains_demo_20261225/chains.json && echo HASCHAIN'
    if ($rc.Out -match 'HASCHAIN') {
        $rr = Invoke-Ssh '/export/server/venv-logdet/bin/python /export/logdet/deploy/scripts/chains_to_mysql.py --chains /export/logdet/chains_demo_20261225/chains.json'
        if ($rr.Code -eq 0) { Write-Ok 'chains_to_mysql 完成' } else { Write-Note 'chains_to_mysql 失败（可忽略，已有旧链）' }
    } else { Write-Note '未找到 chains_demo_20261225/chains.json（首次运行可先跑 30_chain.py）' }
    $gt = Invoke-Ssh 'ls /export/logdet/groundtruth/self-demo-20261225.jsonl /export/logdet/groundtruth/self-demo2-attack-20261225.jsonl 2>/dev/null | wc -l'
    if (($gt.Out -replace '\s', '') -eq '2') {
        $rr = Invoke-Ssh '/export/server/venv-logdet/bin/python /export/logdet/deploy/scripts/groundtruth_to_mysql.py --files /export/logdet/groundtruth/self-demo-20261225.jsonl /export/logdet/groundtruth/self-demo2-attack-20261225.jsonl --replace-source'
        if ($rr.Code -eq 0) { Write-Ok 'groundtruth_to_mysql 完成（116 条）' }
    } else { Write-Note 'groundtruth 文件不齐，跳过 groundtruth 导入' }

    # ------------------------------------------------------------ 3. 实时 API
    Write-Step '3/6 确保 node1 实时 API (:8766)'
    if (Test-Url $apiHealth) {
        Write-Ok ('API 已在运行: ' + $apiBase)
    } else {
        $startApi = 'nohup /export/server/venv-logdet/bin/python /export/logdet/deploy/scripts/live_dashboard_api.py --port ' + $ApiPort + ' > /export/logdet/live_dashboard_api.log 2>&1 < /dev/null & echo API_STARTED'
        $null = Invoke-Ssh $startApi
        $ok = $false
        for ($i = 0; $i -lt 20; $i++) { Start-Sleep -Seconds 1; if (Test-Url $apiHealth) { $ok = $true; break } }
        if (-not $ok) { throw '实时 API 未能在 20s 内就绪；查看 node1:/export/logdet/live_dashboard_api.log' }
        Write-Ok ('API 已启动: ' + $apiBase)
    }

    # ------------------------------------------------------------ 4. Spark 流作业
    Write-Step '4/6 确保 lake / detect（含 Kafka sink）YARN 作业'
    $ra = Invoke-Ssh 'export PATH=/export/server/hadoop-3.4.1/bin:$PATH; yarn application -list 2>/dev/null'
    if ($ra.Code -ne 0) {
        Write-Note 'YARN 查询失败（请确认 node1-3 的 HDFS/YARN 已启动）；跳过 Spark 流作业'
    } else {
        if ($ra.Out -notmatch 'logdet-to-lake') {
            $cmd = 'cd /export/logdet; export HDFS_BASE=' + $HdfsBase + ' NUM_EXECUTORS=1 EXECUTOR_MEM=512m; nohup bash deploy/cluster/submit.sh lake > /export/logdet/lake_live.log 2>&1 < /dev/null & echo LAKE_STARTED'
            $null = Invoke-Ssh $cmd
            Write-Note 'lake 作业已提交（到 RUNNING 可能需要 30-60 秒）'
        } else { Write-Ok 'logdet-to-lake 已存在' }
        if ($ra.Out -notmatch 'logdet-detect-rules') {
            $cmd = 'cd /export/logdet; export HDFS_BASE=' + $HdfsBase + ' NUM_EXECUTORS=1 EXECUTOR_MEM=512m; nohup bash deploy/cluster/submit.sh detect > /export/logdet/detect_live.log 2>&1 < /dev/null & echo DETECT_STARTED'
            $null = Invoke-Ssh $cmd
            Write-Note 'detect 作业已提交（带 kafka sink，到 RUNNING 可能需要 30-60 秒）'
        } else { Write-Ok 'logdet-detect-rules 已存在' }
    }

    # ------------------------------------------------------------ 5. 常驻入库 / 链刷新
    Write-Step '5/6 确保常驻告警入库 + 链自动刷新'
    if ((Get-RemoteProcCount 'alerts_to_mysql.py') -lt 1) {
        $cmd = 'cd /export/logdet; nohup /export/server/venv-logdet/bin/python deploy/scripts/alerts_to_mysql.py --bootstrap ' + $KafkaBootstrap + ' --mysql 127.0.0.1 --from-beginning --group-id logdet-alert-loader-live-20261225 --timeout-ms 604800000 --batch 1 > /export/logdet/alerts_mysql_live.log 2>&1 < /dev/null & echo ALERTS_CONSUMER_STARTED'
        $null = Invoke-Ssh $cmd
        Start-Sleep -Seconds 2
        Write-Ok '告警入库消费者已启动（逐条 INSERT，最长 7 天空闲超时）'
    } else { Write-Ok '告警入库消费者已在运行' }

    if ((Get-RemoteProcCount 'live_chain_updater.py') -lt 1) {
        $cmd = 'nohup /export/server/venv-logdet/bin/python /export/logdet/deploy/scripts/live_chain_updater.py --interval 15 > /export/logdet/live_chain_updater.log 2>&1 < /dev/null & echo CHAIN_UPDATER_STARTED'
        $null = Invoke-Ssh $cmd
        Write-Ok 'live_chain_updater 已启动（每 15 秒检查 alert 变化并重算 attack_chain）'
    } else { Write-Ok 'live_chain_updater 已在运行' }

    # ------------------------------------------------------------ 6. 宿主机服务
    Write-Step '6/6 确保宿主机：靶站 / nginx / 采集器 / 静态服务器 / 自动流量'

    if (-not (Ensure-HostService 'Flask 靶站' 'http://127.0.0.1:8000/' 8000)) {
        $oldLogDir = $env:LOG_DIR
        $env:LOG_DIR = Join-Path $hostLogs 'app'
        $appArgs = @('app.py')
        Start-Process -FilePath $hostVenv -ArgumentList $appArgs -WorkingDirectory $siteDir -WindowStyle Hidden -RedirectStandardOutput (Join-Path $hostLogs 'app\site_live.out.log') -RedirectStandardError (Join-Path $hostLogs 'app\site_live.err.log') | Out-Null
        if ($null -eq $oldLogDir) { Remove-Item Env:\LOG_DIR -ErrorAction SilentlyContinue } else { $env:LOG_DIR = $oldLogDir }
        Start-Sleep -Seconds 2
        if (Test-PortOpen 8000) { Write-Ok 'Flask 靶站已启动 (:8000)' } else { Write-Note 'Flask 靶站未监听 8000，请查看 deploy\host\logs\app\site_live.err.log' }
    }

    if (Test-PortOpen 8080) {
        Push-Location $nginxDir
        & $nginxExe -s reload -c conf\logdet.conf 2>&1 | Out-Null
        Pop-Location
        Write-Ok 'nginx 已在运行 (:8080)，已 reload logdet.conf（含 X-Forwarded-For realip 配置）'
    } else {
        Push-Location $nginxDir
        & $nginxExe -t -c conf\logdet.conf 2>&1 | Out-Null
        $ntest = $LASTEXITCODE
        if ($ntest -eq 0) { Start-Process -FilePath $nginxExe -ArgumentList @('-c', 'conf\logdet.conf') -WorkingDirectory $nginxDir -WindowStyle Hidden | Out-Null }
        Pop-Location
        Start-Sleep -Seconds 1
        if ($ntest -eq 0 -and (Test-PortOpen 8080)) { Write-Ok 'nginx 已启动 (:8080)' } else { Write-Note 'nginx 未启动或配置失败，请检查 deploy\host\nginx-1.30.9\conf\logdet.conf' }
    }

    $accessLog = Join-Path $hostLogs 'nginx\access.log'
    $loginLog = Join-Path $hostLogs 'app\login.jsonl'
    $tailScript = Join-Path $here 'tail_to_kafka.py'
    $tailProcs = Get-HostProc 'tail_to_kafka.py'
    if (-not ($tailProcs | Where-Object { $_.CommandLine -match 'web-access' })) {
        Start-Process -FilePath $hostVenv -ArgumentList @($tailScript, '--path', $accessLog, '--log-type', 'access', '--bootstrap', $KafkaBootstrap, '--topic', 'web-access') -WorkingDirectory $deploy -WindowStyle Hidden -RedirectStandardOutput (Join-Path $hostLogs 'tail_live_access.out.log') -RedirectStandardError (Join-Path $hostLogs 'tail_live_access.err.log') | Out-Null
        Write-Ok 'access 采集器已启动（→ web-access）'
    } else { Write-Ok 'access 采集器已在运行' }
    if (-not ($tailProcs | Where-Object { $_.CommandLine -match 'web-login' })) {
        Start-Process -FilePath $hostVenv -ArgumentList @($tailScript, '--path', $loginLog, '--log-type', 'login', '--bootstrap', $KafkaBootstrap, '--topic', 'web-login') -WorkingDirectory $deploy -WindowStyle Hidden -RedirectStandardOutput (Join-Path $hostLogs 'tail_live_login.out.log') -RedirectStandardError (Join-Path $hostLogs 'tail_live_login.err.log') | Out-Null
        Write-Ok 'login 采集器已启动（→ web-login）'
    } else { Write-Ok 'login 采集器已在运行' }

    if (-not (Test-PortOpen $WebPort)) {
        $staticArgs = @($webServer, '--port', [string]$WebPort, '--web', $web)
        Start-Process -FilePath $hostVenv -ArgumentList $staticArgs -WorkingDirectory $web -WindowStyle Hidden -RedirectStandardOutput (Join-Path $hostLogs 'live_static.out.log') -RedirectStandardError (Join-Path $hostLogs 'live_static.err.log') | Out-Null
        Start-Sleep -Seconds 2
        if (Test-PortOpen $WebPort) { Write-Ok ('大屏 Web 服务已启动（含脉冲接口 /api/live/burst） (' + $webBase + ')') } else { Write-Note '大屏 Web 服务未能启动。' }
    } else { Write-Ok ('大屏 Web 服务已在运行 (' + $webBase + ')') }

    if ($NoTraffic) {
        Write-Note '按 -NoTraffic：未启动自动演示流量'
    } else {
        $feedProcs = Get-HostProc 'live_feed.py'
        if ($feedProcs.Count -lt 1) {
            Start-Process -FilePath $hostVenv -ArgumentList @((Join-Path $here 'live_feed.py')) -WorkingDirectory $deploy -WindowStyle Hidden -RedirectStandardOutput (Join-Path $hostLogs 'live_feed.out.log') -RedirectStandardError (Join-Path $hostLogs 'live_feed.err.log') | Out-Null
            Write-Ok '自动演示流量已启动（24 个公网源 IP：scan/inject/brute_fail/all 分角色种子，之后 normal+轮转循环）'
        } else { Write-Ok '自动演示流量已在运行（live_feed.py）' }
    }

    # ------------------------------------------------------------ 总结
    Write-Host ''
    Write-Host '================================================================' -ForegroundColor Cyan
    Write-Host '  LogDet 实时大屏已就绪' -ForegroundColor White
    Write-Host ('  本机打开 : ' + $dashboardUrl) -ForegroundColor Green
    Write-Host ('  实时 API : ' + $apiBase + '/api/live/overview') -ForegroundColor DarkGray
    try {
        $ov = Invoke-RestMethod -Uri ($apiBase + '/api/live/overview') -TimeoutSec 10
        Write-Host ('  当前真实数据: 告警 ' + $ov.alerts.total + ' · 攻击链 ' + $ov.chains.total + ' · 真值 ' + $ov.groundtruth.total + ' · Kafka ' + $ov.kafka.total) -ForegroundColor DarkGray
    } catch { }
    Write-Host '  说明: 新告警先经 Spark 2 分钟 watermark 才落 Kafka→MySQL；打开大屏后每秒自动刷新。' -ForegroundColor DarkGray
    Write-Host '  关闭本窗口不影响后台服务；想停掉流量可结束 python 的 live_feed.py 进程。' -ForegroundColor DarkGray
    Write-Host '================================================================' -ForegroundColor Cyan
    if (-not $NoBrowser) { Start-Process $dashboardUrl | Out-Null }
    exit 0
} catch {
    Write-Host ''
    Write-Host ('[失败] ' + $_.Exception.Message) -ForegroundColor Red
    Write-Host '提示：检查 node1 SSH、node1 上的 HDFS/YARN/Kafka/MySQL 是否已启动，以及 logs 下的 *.log。' -ForegroundColor Yellow
    exit 1
}

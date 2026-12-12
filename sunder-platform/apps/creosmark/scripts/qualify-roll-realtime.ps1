param([Parameter(Mandatory=$true)][string]$SupabaseCli,[Parameter(Mandatory=$true)][string]$NodeExe,[string]$SdkPackage)
# CM-SEC-B01: disposable stack only. No linked project or existing data.
$ErrorActionPreference='Stop'
$app=Split-Path $PSScriptRoot -Parent
$fixture=Join-Path ([IO.Path]::GetTempPath()) ('cm-sec-b01-rt-'+[Guid]::NewGuid().ToString('N'))
$id='cmsecb01rt'
$db='supabase_db_cmsecb01rt'
$registry=$env:SUPABASE_INTERNAL_IMAGE_REGISTRY
$owned=$false
$result=1
if((& $NodeExe --version) -notmatch '^v24\.') {throw 'Node 24 required'}
if((docker ps -a --format '{{.Names}}') -match $id){throw 'Fixture container exists'}
if((docker volume ls --format '{{.Name}}') -match $id){throw 'Fixture volume exists'}
if((docker network ls --format '{{.Name}}') -match $id){throw 'Fixture network exists'}
$ErrorActionPreference='Continue'
$help=(& $SupabaseCli stop --help 2>$null | Out-String)
$ErrorActionPreference='Stop'
if($help -notmatch '--no-backup'){throw 'Cleanup option unavailable'}
try {
    New-Item -ItemType Directory -Path (Join-Path $fixture 'supabase/migrations') -Force | Out-Null
    $owned=$true
    # Historical rejected publication diagnostic is frozen at B04.
    Get-ChildItem (Join-Path $app 'supabase/migrations/*.sql') | Where-Object {$_.Name -le '20261212172253_cm_sec_invitation_claim_unclaim.sql'} | Copy-Item -Destination (Join-Path $fixture 'supabase/migrations')
    Copy-Item (Join-Path $app 'supabase/plans/20261212165710_roll_events_realtime_publication.sql') (Join-Path $fixture 'supabase/migrations')
    $cfg=@'
project_id = "cmsecb01rt"
[api]
port = 55421
[db]
port = 55422
shadow_port = 55420
major_version = 17
[db.seed]
enabled = false
[realtime]
enabled = true
[studio]
enabled = false
port = 55423
[auth]
enabled = true
site_url = "http://127.0.0.1:55421"
[auth.email]
enable_signup = true
enable_confirmations = false
[storage]
enabled = false
[analytics]
enabled = false
port = 55427
[edge_runtime]
enabled = false
'@
    [IO.File]::WriteAllText((Join-Path $fixture 'supabase/config.toml'),$cfg,[Text.UTF8Encoding]::new($false))
    $env:SUPABASE_INTERNAL_IMAGE_REGISTRY='public.ecr.aws'
    $ErrorActionPreference='Continue'
    & $SupabaseCli --workdir $fixture start -x storage-api,imgproxy,mailpit,postgres-meta,studio,edge-runtime,logflare,vector,supavisor *> (Join-Path $fixture 'start.log')
    $started=$LASTEXITCODE
    $ErrorActionPreference='Stop'
    if($started){throw "Fixture startup failed: $started"}
    Write-Output 'FIXTURE_STARTED'
    docker ps --filter "name=$id" --format '{{.Names}} {{.Image}}'
    $ErrorActionPreference='Continue'
    $status=(& $SupabaseCli --workdir $fixture status -o json 2>$null | Out-String)|ConvertFrom-Json
    $ErrorActionPreference='Stop'
    if($status.API_URL -notin @('http://127.0.0.1:55421','http://localhost:55421')){throw 'Wrong fixture API URL'}
    $env:CM_SEC_RT_URL='http://127.0.0.1:55421'
    $env:CM_SEC_RT_ANON=$status.ANON_KEY
    $env:CM_SEC_RT_SERVICE=$status.SERVICE_ROLE_KEY
    if($SdkPackage){$env:CM_SEC_RT_SDK_PACKAGE=$SdkPackage}
    docker cp (Join-Path $app 'supabase/tests/database/roll_self_visibility_test.sql') "${db}:/tmp/privacy.sql"
    if($LASTEXITCODE){throw 'Test copy failed'}
    $tap=@(docker exec $db psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 -Atf /tmp/privacy.sql)
    $tap
    if($LASTEXITCODE -ne 0 -or ($tap -match '^not ok') -or @($tap -match '^ok ').Count -ne 10){throw 'SQL privacy regression failed'}
    & $NodeExe (Join-Path $app 'scripts/roll-realtime-privacy.acceptance.mjs')
    if($LASTEXITCODE){throw 'Realtime acceptance failed'}
    $result=0
} catch {
    Write-Output ('FIXTURE_FAILURE='+$_.Exception.Message)
    docker ps -a --filter "name=$id" --format '{{.Names}} {{.Status}}'
    # Count diagnostic classes without emitting logs that may include fixture credentials.
    if((docker ps -a --format '{{.Names}}') -contains 'supabase_realtime_cmsecb01rt'){
        $ErrorActionPreference='Continue'
        $lines=@(docker logs --tail 200 supabase_realtime_cmsecb01rt 2>&1 | ForEach-Object {"$_"})
        foreach($word in @('error','replication','publication','subscription','connection')){
            Write-Output ("REALTIME_LOG_"+$word.ToUpper()+"="+@($lines -match $word).Count)
        }
        $ErrorActionPreference='Stop'
    }
} finally {
    Remove-Item Env:CM_SEC_RT_URL,Env:CM_SEC_RT_ANON,Env:CM_SEC_RT_SERVICE,Env:CM_SEC_RT_SDK_PACKAGE -ErrorAction SilentlyContinue
    if($owned){
        $ErrorActionPreference='Continue'
        & $SupabaseCli --workdir $fixture stop --no-backup *> (Join-Path $fixture 'stop.log')
        $stopped=$LASTEXITCODE
        $left=@(docker ps -a --format '{{.Names}}' | Where-Object {$_ -match $id})
        if(!$stopped -and !$left.Count){
            Remove-Item -LiteralPath $fixture -Recurse -Force
            Write-Output 'FIXTURE_REMOVED'
        }else{Write-Output "FIXTURE_CLEANUP_FAILED=$stopped"; $left; $result=1}
    }
    $env:SUPABASE_INTERNAL_IMAGE_REGISTRY=$registry
}
exit $result

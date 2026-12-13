param([Parameter(Mandatory=$true)][string]$SupabaseCli,[Parameter(Mandatory=$true)][string]$NodeExe,[string]$SdkPackage,[switch]$ExerciseExistingPublication,[string]$PlaywrightModule,[switch]$DatabaseOnly,[switch]$ExerciseSettlementEdge,[switch]$SettlementOnly,[switch]$ExerciseScopedEditorBrowser,[switch]$ScopedEditorBrowserOnly)
# CM-SEC-B05: disposable stack only. No linked project or existing data.
$ErrorActionPreference='Stop'
$app=Split-Path $PSScriptRoot -Parent
$fixture=Join-Path ([IO.Path]::GetTempPath()) ('cm-sec-b05-rt-'+[Guid]::NewGuid().ToString('N'))
$id='cmsecb05rt'
$db='supabase_db_cmsecb05rt'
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
    Copy-Item (Join-Path $app 'supabase/migrations/*.sql') (Join-Path $fixture 'supabase/migrations')
    if($ExerciseExistingPublication){Copy-Item (Join-Path $app 'supabase/plans/20261212165710_roll_events_realtime_publication.sql') (Join-Path $fixture 'supabase/migrations'); Write-Output 'EXERCISING_PUBLICATION_REMOVAL'}

    $cfg=@'
project_id = "cmsecb05rt"
[api]
port = 55521
[db]
port = 55522
shadow_port = 55520
major_version = 17
[db.seed]
enabled = false
[realtime]
enabled = true
[studio]
enabled = false
port = 55523
[auth]
enabled = true
site_url = "http://127.0.0.1:55521"
[auth.email]
enable_signup = true
enable_confirmations = false
[storage]
enabled = false
[analytics]
enabled = false
port = 55527
[edge_runtime]
enabled = false
'@
    $excluded='storage-api,imgproxy,mailpit,postgres-meta,studio,edge-runtime,logflare,vector,supavisor'
    if($ExerciseSettlementEdge){
        $cfg=$cfg.Replace("[edge_runtime]`nenabled = false","[edge_runtime]`nenabled = true`ninspector_port = 55528`n[functions.settle-character-ability]`nverify_jwt = true")
        $cfg=$cfg.Replace("[edge_runtime]`r`nenabled = false","[edge_runtime]`nenabled = true`ninspector_port = 55528`n[functions.settle-character-ability]`nverify_jwt = true")
        if($cfg -notmatch 'functions\.settle-character-ability'){throw 'Edge fixture config missing'}
        $destination=Join-Path $fixture 'supabase/functions/settle-character-ability'
        New-Item -ItemType Directory -Path $destination -Force | Out-Null
        Copy-Item (Join-Path $app 'supabase/functions/settle-character-ability/index.ts') $destination
        Copy-Item (Join-Path $app 'supabase/functions/settle-character-ability/rules.mjs') $destination
        $excluded=$excluded.Replace('edge-runtime,','')
        $env:CM_EXP_EDGE='1'
    }
    [IO.File]::WriteAllText((Join-Path $fixture 'supabase/config.toml'),$cfg,[Text.UTF8Encoding]::new($false))
    $env:SUPABASE_INTERNAL_IMAGE_REGISTRY='public.ecr.aws'
    $ErrorActionPreference='Continue'
    & $SupabaseCli --workdir $fixture start -x $excluded *> (Join-Path $fixture 'start.log')
    $started=$LASTEXITCODE
    $ErrorActionPreference='Stop'
    if($started){
        Get-Content (Join-Path $fixture 'start.log') | Where-Object {$_ -match 'ERROR:|SQLSTATE|syntax error|At statement:|Applying migration|failed to start' -and $_ -notmatch 'password|secret|token|key=|authorization'} | Select-Object -Last 12
        throw "Fixture startup failed: $started"
    }
    Write-Output 'FIXTURE_STARTED'
    docker ps --filter "name=$id" --format '{{.Names}} {{.Image}}'
    $ErrorActionPreference='Continue'
    $status=(& $SupabaseCli --workdir $fixture status -o json 2>$null | Out-String)|ConvertFrom-Json
    $ErrorActionPreference='Stop'
    if($status.API_URL -notin @('http://127.0.0.1:55521','http://localhost:55521')){throw 'Wrong fixture API URL'}
    $env:CM_SEC_RT_URL='http://127.0.0.1:55521'
    $env:CM_SEC_RT_ANON=$status.ANON_KEY
    $env:CM_SEC_RT_SERVICE=$status.SERVICE_ROLE_KEY
    if($SdkPackage){$env:CM_SEC_RT_SDK_PACKAGE=$SdkPackage}
    if(!$SettlementOnly){
    $tests=Join-Path $app 'supabase/tests/database'
    docker cp $tests "${db}:/tmp/cm-b05-tests"
    if($LASTEXITCODE){throw 'Database test copy failed'}
    $total=0
    foreach($file in (Get-ChildItem $tests -Filter '*.sql' | Sort-Object Name)){
        $tap=@(docker exec $db psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 -Atf ("/tmp/cm-b05-tests/"+$file.Name))
        $code=$LASTEXITCODE
        $plan=@($tap | Where-Object {$_ -match '^1\.\.\d+$'})
        $passed=@($tap -match '^ok ').Count
        if($code -ne 0 -or $plan.Count -ne 1 -or $passed -ne [int]($plan[0].Substring(3)) -or ($tap -match '^not ok|^# Looks like|# SKIP|# TODO')){
            $tap; throw ("Database test failed: "+$file.Name)
        }
        $total+=$passed
        Write-Output ($file.Name+': '+$passed+'/'+$passed)
    }
    Write-Output ("PGTAP_TOTAL="+$total)
    if(Test-Path (Join-Path $app 'supabase/plans/cm_exp_legacy_preflight.sql')){
        docker cp (Join-Path $app 'supabase/plans/cm_exp_legacy_preflight.sql') "${db}:/tmp/cm-exp-legacy.sql"
        if($LASTEXITCODE){throw 'Progression preflight copy failed'}
        docker exec $db psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 -f /tmp/cm-exp-legacy.sql
        if($LASTEXITCODE){throw 'Progression preflight failed'}
        Write-Output 'PROGRESSION_PREFLIGHT_QUALIFIED'
    }
    $env:ARKPTN04_TEST_DB_CONTAINER=$db
    $env:CREOSMARK_TEST_DB_CONTAINER=$db
    & $NodeExe --test (Join-Path $app 'scripts/custody-departure-concurrency.acceptance.mjs')
    if($LASTEXITCODE){throw 'Custody concurrency failed'}
    & $NodeExe --test (Join-Path $app 'scripts/campaign-creation-concurrency.test.mjs')
    if($LASTEXITCODE){throw 'Campaign creation concurrency failed'}
    }else{Write-Output 'SETTLEMENT_ONLY_PGTAP_AND_CUSTODY_NOT_RUN'}
    if(!$ScopedEditorBrowserOnly){
    & $NodeExe (Join-Path $app 'scripts/ability-settlement.acceptance.mjs')
    if($LASTEXITCODE){throw 'Ability settlement acceptance failed'}
    }else{Write-Output 'SCOPED_EDITOR_BROWSER_ONLY_SETTLEMENT_ACCEPTANCE_NOT_RUN'}

    if(!$DatabaseOnly -and !$SettlementOnly){
    & $NodeExe (Join-Path $app 'scripts/roll-private-transport.acceptance.mjs')
    if($LASTEXITCODE){throw 'Realtime acceptance failed'}
    }else{Write-Output 'DATABASE_ONLY_REALTIME_ACCEPTANCE_NOT_RUN'}
    if($PlaywrightModule -and !$DatabaseOnly -and !$SettlementOnly){
        $env:CM_SEC_BROWSER_PLAYWRIGHT=$PlaywrightModule
        & $NodeExe (Join-Path $app 'scripts/cm-sec-browser.acceptance.mjs')
        if($LASTEXITCODE){throw 'Browser acceptance failed'}
    }
    if($ExerciseScopedEditorBrowser -or $ScopedEditorBrowserOnly){
        if(!$PlaywrightModule){throw 'Playwright module required'}
        $env:CM_SEC_BROWSER_PLAYWRIGHT=$PlaywrightModule
        & $NodeExe (Join-Path $app 'scripts/scoped-editor-browser.acceptance.mjs')
        if($LASTEXITCODE){throw 'Scoped editor browser acceptance failed'}
    }
    $result=0
} catch {
    Write-Output ('FIXTURE_FAILURE='+$_.Exception.Message)
    docker ps -a --filter "name=$id" --format '{{.Names}} {{.Status}}'
    # Count diagnostic classes without emitting logs that may include fixture credentials.
    if((docker ps -a --format '{{.Names}}') -contains 'supabase_realtime_cmsecb05rt'){
        $ErrorActionPreference='Continue'
        $lines=@(docker logs --tail 200 supabase_realtime_cmsecb05rt 2>&1 | ForEach-Object {"$_"})
        foreach($word in @('error','replication','publication','subscription','connection')){
            Write-Output ("REALTIME_LOG_"+$word.ToUpper()+"="+@($lines -match $word).Count)
        }
        $ErrorActionPreference='Stop'
    }
} finally {
    Remove-Item Env:CM_SEC_RT_URL,Env:CM_SEC_RT_ANON,Env:CM_SEC_RT_SERVICE,Env:CM_SEC_RT_SDK_PACKAGE,Env:ARKPTN04_TEST_DB_CONTAINER,Env:CREOSMARK_TEST_DB_CONTAINER,Env:CM_SEC_BROWSER_PLAYWRIGHT,Env:CM_EXP_EDGE -ErrorAction SilentlyContinue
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

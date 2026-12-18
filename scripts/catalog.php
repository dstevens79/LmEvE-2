<?php
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__.'/../api/_lib/common.php';
$job=$argv[1]??'';
if (!in_array($job,['sde','icons'],true)) exit(2);
$dir=api_storage_dir();
if (!$dir) exit(1);
$config=api_get_db_config();
$lock=fopen("$dir/$job-import.lock",'c');
if (!$lock || !flock($lock,LOCK_EX|LOCK_NB)) exit(2);
$log=fopen("$dir/$job-import.log",'w');
if (!$log) exit(1);
fwrite($log,gmdate('c')." Checking $job\n");
$env=['PATH'=>'/usr/bin:/bin','DB_HOST'=>$config['host'],'DB_PORT'=>(string)$config['port'],
    'DB_USER'=>$config['username'],'MYSQL_PWD'=>$config['password']];
$cmd=['/usr/bin/python3','-u',__DIR__.'/catalog.py',$job];
if (($argv[2]??'')==='--force') $cmd[]='--force';
$p=proc_open($cmd,[0=>['file','/dev/null','r'],1=>$log,2=>$log],$pipes,null,$env);
$ok=$p && proc_close($p)===0;
if ($ok && $job==='icons') {
    try {
        require_once __DIR__.'/export-icons.php';
        $count=export_icons(api_connect([]),__DIR__.'/../assets/type-icons');
        if ($count) fwrite($log,"Published $count item icons to disk\n");
    } catch (Throwable $e) {
        fwrite($log,"Icon cache export failed\n");
        $ok=false;
    }
}
fwrite($log,"LMEVE_SDE_STATUS=".($ok?'success':'failed')."\n");
if ($ok && $job==='sde' && strpos(file_get_contents("$dir/$job-import.log"),'Published sde')!==false) touch("$dir/sde-installed");
exit($ok?0:1);

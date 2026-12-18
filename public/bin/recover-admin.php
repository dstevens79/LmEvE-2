<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__.'/../api/_lib/bootstrap-auth.php';
function stop_recovery(string $reason): void { fwrite(STDERR,$reason."\n"); exit(1); }
if ($argc!==2 || !is_dir($argv[1]) || !is_writable($argv[1]))
    stop_recovery('Pass the active storage directory as the only argument. Run as the PHP service user.');
$dir=realpath($argv[1]);
$file=$dir.'/bootstrap-users.json';
if (is_link($file)) stop_recovery('Refusing a symbolic link.');
$existing=null;
if (file_exists($file)) {
    $existing=json_decode((string)file_get_contents($file),true);
    if (!is_array($existing['users']??null))
        stop_recovery('Invalid account file. Move it aside for recovery before creating a new store.');
}
if (!function_exists('stream_isatty') || !stream_isatty(STDIN)) stop_recovery('Use an interactive terminal.');
exec('stty -echo',$out,$rc);
if ($rc) stop_recovery('Cannot mask terminal input.');
register_shutdown_function(static function(){system('stty echo');});
fwrite(STDERR,'New offline admin password: ');
$pass=rtrim((string)fgets(STDIN),"\r\n");
fwrite(STDERR,"\nConfirm: ");
$confirm=rtrim((string)fgets(STDIN),"\r\n");
if ($pass!==$confirm || strlen($pass)<12 || strlen($pass)>64) stop_recovery('Use matching passwords of 12 to 64 bytes.');
$data=bootstrap_initial_admin($pass);
foreach ($existing['users']??[] as $user) {
    if (strtolower((string)($user['username']??''))!=='admin') $data['users'][]=$user;
}
$tmp=tempnam($dir,'.recovery-');
if (!$tmp || !file_put_contents($tmp,json_encode($data,JSON_THROW_ON_ERROR)) || !rename($tmp,$file))
    stop_recovery('Unable to save account file.');
echo "\nOffline admin saved.\n";

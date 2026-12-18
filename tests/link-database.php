<?php
declare(strict_types=1);
if (PHP_SAPI!=='cli') exit(1);
require_once 'bin/link-database.php';
$dir=sys_get_temp_dir().'/lm-link-'.bin2hex(random_bytes(8));
mkdir($dir,0700);
$file=$dir.'/settings.json';
$db=['host'=>'192.0.2.22','port'=>3306,'database'=>'lmeve2','username'=>'lmeve','password'=>bin2hex(random_bytes(16))];
try {
    $online=static function($candidate) use ($db) { return $candidate===$db; };
    foreach (['{broken','{"settings":{"database":{"host":"localhost"}}}'] as $old) {
        file_put_contents($file,$old);
        try { link_database($file,$db,$online); throw new Exception('Accepted invalid or existing settings'); }
        catch (RuntimeException $expected) {}
        if (file_get_contents($file)!==$old) throw new Exception('Changed settings');
    }
    unlink($file);
    try { link_database($file,$db,static function(){return false;}); throw new Exception('Accepted offline database'); }
    catch (RuntimeException $expected) {}
    if (file_exists($file)) throw new Exception('Unexpected settings');
    link_database($file,$db,$online);
    $result=json_decode(file_get_contents($file),true)['database'];
    unset($result['revision']);
    if ($result!==$db || (fileperms($file)&0777)!==0600) throw new Exception('Failed to store checked login');
    echo "PASS database bootstrap and preservation of saved settings\n";
} finally { @unlink($file); @unlink($file.'.lock'); rmdir($dir); }

<?php
if (PHP_SAPI!=='cli') exit(1);
require_once 'api/_lib/bootstrap-auth.php';
$dir=sys_get_temp_dir().'/lm-test-'.bin2hex(random_bytes(8));
mkdir($dir,0700);
function api_storage_dir(): string { global $dir;return $dir; }
$file=bootstrap_users_path();
try {
    foreach ([false,'','{broken','{"users":[]}'] as $raw) {
        if ($raw!==false) file_put_contents($file,$raw);
        if (bootstrap_find_user('admin')!==null || @file_get_contents($file)!==$raw) throw new Exception('Unexpected account creation');
    }
    $password=bin2hex(random_bytes(18));
    if (!bootstrap_users_save(bootstrap_initial_admin($password)) || !bootstrap_verify_login('admin',$password)) throw new Exception('Admin provisioning failed');
    echo "PASS offline store preservation and explicit provisioning\n";
} finally { @unlink($file); rmdir($dir); }

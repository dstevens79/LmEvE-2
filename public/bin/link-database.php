<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__.'/../api/_lib/esi-readiness.php';

function link_database(string $file, array $candidate, callable $check): void {
    if (!api_secret_is_real($candidate['password']) || !$check($candidate))
        throw new RuntimeException('Cannot open the selected LMeve schema. Check the login, host and database upgrade.');
    $lock=fopen($file.'.lock','c');
    if (!$lock || !flock($lock,LOCK_EX)) throw new RuntimeException('Cannot lock settings.');
    $tmp=null;
    try {
        $data=[];
        if (file_exists($file)) {
            $data=json_decode(file_get_contents($file),true);
            if (!is_array($data) || (array_key_exists('settings',$data) && !is_array($data['settings'])))
                throw new RuntimeException('Invalid settings file. Review storage first.');
        }
        $root=api_resolve_settings_root($data);
        if (array_key_exists('database',$root))
            throw new RuntimeException('A database configuration already exists. Use Connectivity to edit it.');
        $candidate['revision']=bin2hex(random_bytes(16));
        $root['database']=$candidate;
        if (isset($data['settings'])) $data['settings']=$root;
        else $data=$root;
        $json=json_encode($data,JSON_THROW_ON_ERROR|JSON_PRETTY_PRINT);
        $tmp=tempnam(dirname($file),'.db-');
        if (!$tmp || file_put_contents($tmp,$json)!==strlen($json) || !rename($tmp,$file))
            throw new RuntimeException('Cannot save database settings.');
        $tmp=null;
    } finally {
        if ($tmp) @unlink($tmp);
        fclose($lock);
    }
}

if (realpath($_SERVER['SCRIPT_FILENAME'])===__FILE__) {
    if ($argc!==6) exit(2);
    umask(0077);
    try {
        link_database($argv[1].'/settings.json',[
            'host'=>$argv[2], 'port'=>(int)$argv[3], 'database'=>$argv[4],
            'username'=>$argv[5], 'password'=>stream_get_contents(STDIN)
        ],static function(array $config): bool { return api_esi_database_status($config)['schemaReady']; });
    } catch (Throwable $e) {
        fwrite(STDERR,$e->getMessage()." Saved settings unchanged.\n");
        exit(1);
    }
}

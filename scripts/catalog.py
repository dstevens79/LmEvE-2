"""Update static EVE tables from verified upstream archives. Run via catalog.php."""
import gzip, hashlib, json, os, re, struct, subprocess, sys, tempfile, urllib.request, zipfile
from pathlib import Path

job = sys.argv[1]
mysql = ['mysql','--no-defaults','--binary-mode','--local-infile=0','--batch','--skip-column-names',
         '--default-character-set=utf8mb4','-h',os.environ['DB_HOST'],'-P',os.environ['DB_PORT'],
         '-u',os.environ['DB_USER'],'EveStaticData']
def sql(statement):
    return subprocess.check_output(mysql, input=statement.encode()).decode().strip()

def download(url, path, checksum, algorithm):
    digest = hashlib.new(algorithm)
    if not path.exists():
        subprocess.run(['curl','--proto','=https','-fsSL','--retry','2','--max-time','900','-o',str(path),url],check=True)
    with path.open('rb') as f:
        for block in iter(lambda:f.read(1048576),b''):
            digest.update(block)
    if digest.hexdigest()!=checksum:
        raise ValueError('Archive checksum mismatch')

def batch(out, table, rows):
    size=48 if table=='lmIconImages' else 2000
    for i in range(0,len(rows),size):
        out.write(('INSERT INTO lmNew_'+table+' VALUES '+','.join(rows[i:i+size])+';\n').encode())

def icons(out, path):
    with zipfile.ZipFile(path) as z:
        metadata=json.loads(z.read('service_metadata.json'))
        images={}
        links=[]
        for typeid, entry in metadata.items():
            for variant in ('icon','bp','bpc','reaction','relic'):
                name=entry.get(variant)
                if not name: continue
                if name not in images:
                    if z.getinfo(name).file_size>65535: raise ValueError('Unexpected icon size')
                    data=z.read(name)
                    if data[:8]!=b'\x89PNG\r\n\x1a\n' or struct.unpack('>II',data[16:24])!=(64,64):
                        raise ValueError('Invalid icon')
                    images[name]=(len(images)+1,data)
                links.append("(%d,'%s',%d)"%(int(typeid),variant,images[name][0]))
        out.write(b"""SET autocommit=0;
DROP TABLE IF EXISTS lmNew_lmIconImages,lmNew_lmTypeIcons;
CREATE TABLE lmNew_lmIconImages (id INT PRIMARY KEY,png BLOB NOT NULL) ENGINE=InnoDB;
CREATE TABLE lmNew_lmTypeIcons (typeID INT,variant VARCHAR(10),imageID INT NOT NULL,PRIMARY KEY(typeID,variant)) ENGINE=InnoDB;
""")
        batch(out,'lmIconImages',['(%d,0x%s)'%(i,b.hex()) for i,b in images.values()])
        batch(out,'lmTypeIcons',links)
        out.write(b"COMMIT;\n")
        print(len(images),'unique PNGs and',len(links),'type variants')
        return ['lmTypeIcons','lmIconImages']

def sde(out,path):
    tables=[]
    mode=None
    with gzip.open(path,'rb') as stream:
        for line in stream:
            if mode=='create':
                if line.startswith(b') ENGINE=InnoDB'): mode=None
                elif not line.startswith(b'  '): raise ValueError('Unexpected table definition')
                out.write(line)
            elif mode=='insert':
                if not line.startswith(b'('): raise ValueError('Unexpected row')
                out.write(line)
                if line.rstrip().endswith(b';'): mode=None
            elif line.startswith(b'CREATE TABLE '):
                name=re.fullmatch(rb'CREATE TABLE `(\w+)` \(\s*',line)[1].decode()
                if name.lower().startswith('lm'): raise ValueError('Reserved table name')
                tables.append(name)
                out.write(('DROP TABLE IF EXISTS lmNew_'+name+';\nCREATE TABLE lmNew_'+name+' (\n').encode())
                mode='create'
            elif line.startswith(b'INSERT INTO '):
                if line.strip()!=('INSERT INTO `'+tables[-1]+'` VALUES').encode(): raise ValueError('Unexpected insert')
                out.write(('INSERT INTO lmNew_'+tables[-1]+' VALUES\n').encode())
                mode='insert'
            elif line.strip() and not line.startswith((b'--',b'/*',b'DROP TABLE',b'LOCK TABLES',b'UNLOCK TABLES')):
                raise ValueError('Unrecognized dump format')
    if mode or len(tables)<90: raise ValueError('Incomplete static data')
    return tables

def run(tmp):
    if job=='icons':
        release=json.load(urllib.request.urlopen('https://api.github.com/repos/SentientTurtle/EVE-TurtleTools/releases/latest',timeout=40))
        asset=next(a for a in release['assets'] if a['name']=='Service.Bundle.zip')
        url=asset['browser_download_url']
        checksum=asset['digest'].split('sha256:')[1]
        version=release['tag_name']
        archive=tmp/'icons.zip'
    else:
        url='https://www.fuzzwork.co.uk/dump/latest-mysql.sql.gz'
        checksum=urllib.request.urlopen(url+'.md5sum',timeout=40).read().decode().split()[0]
        version=checksum
        archive=tmp/'latest.sql.gz'
    if not re.fullmatch('[a-zA-Z0-9-]+',version): raise ValueError('Unexpected release ID')
    current=set(sql('SHOW TABLES').splitlines())
    stamp='lmVersion_'+job
    expected={'lmIconImages','lmTypeIcons'} if job=='icons' else {'invTypes','industryActivityProducts','staStations','planetSchematicsTypeMap'}
    if expected<=current and stamp in current and sql('SELECT version FROM '+stamp)==version and '--force' not in sys.argv:
        print(job,version,'already current')
        return
    print('Checking',job,version)
    download(url,archive,checksum,'sha256' if job=='icons' else 'md5')
    print('Building staging tables')
    with tempfile.TemporaryFile(dir=tmp) as out:
        out.write(b"SET time_zone='+00:00';\n")
        names=(icons if job=='icons' else sde)(out,archive)
        out.write(("DROP TABLE IF EXISTS lmNew_%s; CREATE TABLE lmNew_%s AS SELECT '%s' AS version,UTC_TIMESTAMP() AS installed;\n"%(stamp,stamp,version)).encode())
        print('Importing',len(names),'tables into EveStaticData')
        out.seek(0)
        subprocess.run(mysql,stdin=out,check=True)
    checks={'invTypes':40000,'industryActivityProducts':1000,'industryActivitySkills':1000,'staStations':1000,'planetSchematicsTypeMap':100} if job=='sde' else {'lmIconImages':5000,'lmTypeIcons':40000}
    for name,minimum in checks.items():
        if name not in names: raise ValueError('Missing '+name)
        count=int(sql('SELECT COUNT(*) FROM lmNew_'+name))
        print(name,count)
        if count<minimum: raise ValueError('Insufficient rows')
    if job=='sde':
        sql('SELECT t.typeName,t.volume,p.productTypeID FROM lmNew_invTypes t JOIN lmNew_industryActivityProducts p ON p.typeID=t.typeID LIMIT 1')
        sql('SELECT m.typeID,m.quantity,s.cycleTime FROM lmNew_planetSchematicsTypeMap m JOIN lmNew_planetSchematics s ON s.schematicID=m.schematicID WHERE m.isInput=0 LIMIT 1')
    if job=='icons' and int(sql("SELECT COUNT(*) FROM lmNew_lmTypeIcons t JOIN lmNew_lmIconImages i ON i.id=t.imageID WHERE variant='icon'"))<40000:
        raise ValueError('Incomplete icon links')
    names.append(stamp)
    old=[n for n in names if n in current]
    changes=[f'`{n}` TO lmOld_{n}' for n in old]+[f'lmNew_{n} TO `{n}`' for n in names]
    if old:
        sql('DROP TABLE IF EXISTS '+','.join('lmOld_'+n for n in old))
    sql('SET lock_wait_timeout=25; RENAME TABLE '+','.join(changes))
    print('Published',job,version)
    if old: sql('DROP TABLE '+','.join('lmOld_'+n for n in old))

with tempfile.TemporaryDirectory() as directory:
    run(Path(directory))

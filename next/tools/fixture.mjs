import {generateKeyPairSync} from "node:crypto";
import {execFileSync} from "node:child_process";
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from "node:fs";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {identity} from "./path.mjs";

export async function fixture(label, out) {
  const {signLogin} = await import(pathToFileURL(join(out,"web/login.mjs")));
  const tmp = mkdtempSync(join(out,"identity-"));
  try {
    const pem = generateKeyPairSync("ec",{namedCurve:"prime256v1"}).privateKey.export({type:"pkcs8",format:"pem"});
    writeFileSync(join(tmp,"key"), pem,{mode:0o600});
    writeFileSync(join(tmp,"req.cnf"),"[req]\ndistinguished_name=dn\n[dn]\nCN=Odesk\n");
    execFileSync("openssl", ["req","-config","req.cnf","-new","-x509","-key","key","-out","cert","-days","1","-subj","/CN="+label],
                 {cwd:tmp,stdio:"pipe"});
    return await identity(readFileSync(join(tmp,"cert")),pem,signLogin);
  } finally { rmSync(tmp,{recursive:true,force:true}); }
}

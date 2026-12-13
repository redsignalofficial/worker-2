require("dotenv").config();
const Fastify=require("fastify");
const {Pool}=require("pg");
const {verifyTransaction}=require("./bakong");
const {loadBakongToken}=require("./secrets");

const required=["DATABASE_URL","INTERNAL_WORKER_SECRET","BAKONG_API_URL","SECRETS_ENCRYPTION_KEY"];
for(const key of required) if(!process.env[key]) throw new Error(`Missing required environment variable: ${key}`);

const pool=new Pool({
  connectionString:process.env.DATABASE_URL,
  ssl:process.env.PGSSL==="false"?false:{rejectUnauthorized:false},
  max:Number(process.env.PG_POOL_MAX||3),
  idleTimeoutMillis:30000,
  connectionTimeoutMillis:10000
});
const app=Fastify({logger:{level:process.env.LOG_LEVEL||"info"},trustProxy:true,bodyLimit:16384});

app.get("/health",async(_req,reply)=>{
  try{await pool.query("SELECT 1");return {status:"ok",worker:process.env.WORKER_ID||"rindev-worker"};}
  catch(error){app.log.error({err:error},"DB health failed");return reply.code(503).send({status:"degraded"});}
});

app.post("/internal/verify",async(request,reply)=>{
  const expected=process.env.INTERNAL_WORKER_SECRET;
  const supplied=request.headers["x-rindev-worker-secret"];
  if(typeof supplied!=="string"||supplied.length!==expected.length||!require("node:crypto").timingSafeEqual(Buffer.from(supplied),Buffer.from(expected)))
    return reply.code(401).send({error:"unauthorized"});

  const {transactionId,md5}=request.body||{};
  if(typeof transactionId!=="string"||!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(transactionId)||typeof md5!=="string"||!md5.trim()||md5.length>128)
    return reply.code(400).send({error:"invalid_request"});

  const exists=await pool.query("SELECT id FROM rindev.transactions WHERE id=$1",[transactionId]);
  if(!exists.rowCount)return reply.code(404).send({error:"transaction_not_found"});

  try{
    const result=await verifyTransaction({md5:md5.trim()});
    await pool.query(
      `INSERT INTO rindev.bakong_logs(transaction_id,action,request_md5,response,http_status,error_message)
       VALUES($1,'verify_khqr',$2,$3::jsonb,200,NULL)`,
      [transactionId,md5,JSON.stringify(result)]
    );
    return {ok:true,worker:process.env.WORKER_ID||"rindev-worker",verification_response:result};
  }catch(error){
    await pool.query(
      `INSERT INTO rindev.bakong_logs(transaction_id,action,request_md5,response,http_status,error_message)
       VALUES($1,'verify_khqr',$2,$3::jsonb,$4,$5)`,
      [transactionId,md5,error.response==null?null:JSON.stringify(error.response),error.statusCode||502,String(error.message).slice(0,1000)]
    );
    request.log.error({err:error,transactionId},"Bakong verification failed");
    return {ok:false,worker:process.env.WORKER_ID||"rindev-worker",verification_error:error.message};
  }
});

async function start(){
  await pool.query("SELECT 1");
  process.env.BAKONG_API_TOKEN = await loadBakongToken(pool);
  await app.listen({port:Number(process.env.PORT||10000),host:process.env.HOST||"0.0.0.0"});
}
async function shutdown(signal){
  app.log.info({signal},"Shutting down");
  try{await app.close();await pool.end();process.exit(0);}
  catch(error){app.log.error({err:error},"Shutdown failed");process.exit(1);}
}
process.once("SIGTERM",()=>shutdown("SIGTERM"));
process.once("SIGINT",()=>shutdown("SIGINT"));
start().catch(async(error)=>{app.log.error({err:error},"Startup failed");try{await pool.end();}catch{}process.exit(1);});

import json,subprocess,sys,time,urllib.request,concurrent.futures as cf
F="b1ghnlv1kcfnlc4uabvr"
TOK=subprocess.check_output(["yc","iam","create-token"]).decode().strip()
MODELS={"A":"yandexgpt-5.1","B":"aliceai-llm","C":"deepseek-v4.1-flash"}
cases=json.load(open(sys.argv[1]))
H={"Authorization":"Bearer "+TOK,"Content-Type":"application/json","x-data-logging-enabled":"false","OpenAI-Project":F}
def post(url,body):
    req=urllib.request.Request(url,data=json.dumps(body).encode(),headers=H)
    with urllib.request.urlopen(req,timeout=90) as r: return json.loads(r.read())
def call(m,msgs):
    t=time.time()
    try:
        body={"model":f"gpt://{F}/{m}","messages":[{"role":x["role"],"content":x["text"]} for x in msgs],"temperature":0.5,"max_tokens":600}
        if "deepseek" in m: body["reasoning_effort"]="none"
        j=post("https://llm.api.cloud.yandex.net/v1/chat/completions",body)
        u=j.get("usage",{})
        return {"text":j["choices"][0]["message"]["content"].strip(),"in":u.get("prompt_tokens"),"out":u.get("completion_tokens"),"sec":round(time.time()-t,1)}
    except Exception as e:
        err=str(e)
        try: err+=" "+e.read().decode()[:300]
        except Exception: pass
        try:
            j=post("https://llm.api.cloud.yandex.net/foundationModels/v1/completion",{"modelUri":f"gpt://{F}/{m}","completionOptions":{"stream":False,"temperature":0.5,"maxTokens":"600","reasoningOptions":{"mode":"DISABLED"}},"messages":msgs})
            a=j["result"]; u=a.get("usage",{})
            return {"text":a["alternatives"][0]["message"]["text"].strip(),"in":u.get("inputTextTokens"),"out":u.get("completionTokens"),"sec":round(time.time()-t,1),"api":"native"}
        except Exception as e2:
            try: err+=" | native: "+str(e2)+" "+e2.read().decode()[:300]
            except Exception: err+=" | native: "+str(e2)
            return {"error":err}
jobs=[(c,k,m) for c in cases for k,m in MODELS.items()]
out={c["id"]:{"mode":c["mode"],"last":c["messages"][-1]["text"],"ref":c["ref"],"hist":[x for x in c["messages"][1:]]} for c in cases}
with cf.ThreadPoolExecutor(6) as ex:
    futs={ex.submit(call,m,c["messages"]):(c["id"],k) for c,k,m in jobs}
    for i,f in enumerate(cf.as_completed(futs)):
        cid,k=futs[f]; out[cid][k]=f.result()
        if "error" in out[cid][k]: print("ERR",cid,k,out[cid][k]["error"][:300])
        if i%12==0: print("done",i+1,"/",len(jobs),flush=True)
json.dump(out,open("/tmp/res.json","w"),ensure_ascii=False)
print("RUN_OK")

import test from 'node:test';
import assert from 'node:assert/strict';
import {queueKey,retryable} from '../src/ui/offline';
test('offline queues cannot share storage between accounts, companies or action types',()=>{
 const scopes=[queueKey('a','one','reports'),queueKey('b','one','reports'),queueKey('a','two','reports'),queueKey('a','one','actions')];
 assert.equal(new Set(scopes).size,4);assert.throws(()=>queueKey('','one','reports'));assert.throws(()=>queueKey('a','','reports'));
 assert.notEqual(queueKey('a:b','c','reports'),queueKey('a','b:c','reports'));
});
test('temporary server and rate failures preserve queued work, validation failures require review',()=>{
 for(const status of [undefined,402,408,425,429,500,502,503,504])assert.equal(retryable(status),true);
 for(const status of [400,401,403,404,409,422])assert.equal(retryable(status),false);
});

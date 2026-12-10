import { fileURLToPath } from 'node:url';
import { openRepo } from './engineering-core.mjs';
import { loadContracts, operationalStatus, acceptQualification } from './operations-core.mjs';
import { assignmentStatus, applyAssignment } from './assignment-core.mjs';

try {
    const [command,...args] = process.argv.slice(2);
    const repo = openRepo(fileURLToPath(new URL('../../../../',import.meta.url)));
    let result;
    if (command === 'contracts' && args.length === 0) result = loadContracts(repo);
    else if (command === 'status' && args.length === 0) result = operationalStatus(repo);
    else if (command === 'assignment-status' && args.length === 0) result = assignmentStatus(repo);
    else if (command === 'assignment-event' && args.length === 4 &&
        args[0] === '--token' && args[2] === '--event-base64' &&
        /^[A-Za-z0-9+/]+={0,2}$/.test(args[3]) && args[3].length <= 32768) {
        result = applyAssignment(repo,args[1],JSON.parse(Buffer.from(args[3],'base64').toString('utf8')));
    }
    else if (command === 'accept-qualification' && args.length === 4 &&
        args[0] === '--token' && args[2] === '--history-base64' &&
        /^[A-Za-z0-9+/]+={0,2}$/.test(args[3]) && args[3].length <= 32768) {
        result = acceptQualification(repo,args[1],JSON.parse(Buffer.from(args[3],'base64').toString('utf8')));
    } else throw new Error('Expected contracts, status, assignment-status, assignment-event --token TOKEN --event-base64 BASE64, or accept-qualification --token TOKEN --history-base64 BASE64');
    console.log(JSON.stringify({ok:true,command,result},null,2));
} catch(error) {
    console.error(JSON.stringify({ok:false,error:error.message},null,2));
    process.exitCode=1;
}

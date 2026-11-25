import { Controller, Get } from '@nestjs/common'
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger'
import type { AccessClaims } from '@nick-lukashik/auth'
import { Caller } from '@nick-lukashik/auth/nest'
import { ApiErrors } from '../common/openapi/openapi.js'
import { hasTailorRole, SignedIn } from './access.guard.js'
import { type Me, meSchema } from './access.schemas.js'

/** Any signed-in person: who they are and whether Tailor is open to them. */
@ApiTags('access')
@Controller('me')
@SignedIn()
export class MeController {
    @Get()
    @ApiOperation({
        summary: 'The caller: user id and whether they may use Tailor (the tailor role)',
    })
    @ApiOkResponse({
        standardSchema: meSchema,
    })
    @ApiErrors(401)
    me(@Caller() caller: AccessClaims): Me {
        return {
            userId: caller.userId,
            allowed: hasTailorRole(caller),
        }
    }
}

import {
    applyDecorators,
    type CanActivate,
    type ExecutionContext,
    Inject,
    Injectable,
    SetMetadata,
    UseGuards,
} from '@nestjs/common'
import type { ConfigType } from '@nestjs/config'
import { Reflector } from '@nestjs/core'
import { ApiBearerAuth } from '@nestjs/swagger'
import type { AccessClaims } from '@nick-lukashik/auth'
import { AccessTokenGuard, type AuthenticatedRequest } from '@nick-lukashik/auth/nest'
import { AppError } from '../common/http/app-error.js'
import { accessConfig } from '../config/config.js'

/** The id-api role that opens Tailor. */
export const TAILOR_ROLE = 'tailor'

export const hasTailorRole = (claims: Pick<AccessClaims, 'roles'>) => claims.roles.includes(TAILOR_ROLE)

/** The one person of the open mode: every caller is them. */
export const OPEN_USER_ID = '00000000-0000-7000-8000-000000000001'

/** The caller of the open mode: no session, the `tailor` role, never expires. */
export const openCaller = (): AccessClaims => ({
    userId: OPEN_USER_ID,
    sessionId: OPEN_USER_ID,
    roles: [
        TAILOR_ROLE,
    ],
    grants: [],
    accessVersion: 0,
    permissions: new Set(),
    expiresAt: new Date(8.64e15),
})

const TAILOR_ROLE_REQUIRED = 'access:tailor-role-required'

/**
 * Who the caller is. `token` mode: a valid access token of id-api (401
 * without, 503 when its keys cannot be fetched), checked by the platform's
 * AccessTokenGuard. `open` mode (local stands and e2e): nothing is asked and
 * the caller is the one local person. Then, on `@TailorAccess()` routes, the
 * `tailor` role (403 otherwise). Either way `@Caller()` gives the claims.
 */
@Injectable()
export class AccessGuard implements CanActivate {
    constructor(
        @Inject(accessConfig.KEY) private readonly config: ConfigType<typeof accessConfig>,
        private readonly tokens: AccessTokenGuard,
        private readonly reflector: Reflector,
    ) {}

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const request = context.switchToHttp().getRequest<AuthenticatedRequest>()
        if (this.config.mode === 'open') request.auth = openCaller()
        else await this.tokens.canActivate(context)
        const roleRequired = this.reflector.getAllAndOverride<boolean | undefined>(TAILOR_ROLE_REQUIRED, [
            context.getHandler(),
            context.getClass(),
        ])
        if (roleRequired && !(request.auth && hasTailorRole(request.auth))) throw new AppError('FORBIDDEN', 'Forbidden')
        return true
    }
}

/** Any signed-in person (401 without a valid token). */
export const SignedIn = () => applyDecorators(ApiBearerAuth(), UseGuards(AccessGuard))

/** A signed-in person with the `tailor` role (403 FORBIDDEN otherwise). */
export const TailorAccess = () =>
    applyDecorators(ApiBearerAuth(), SetMetadata(TAILOR_ROLE_REQUIRED, true), UseGuards(AccessGuard))
